import sharp from "sharp";
import type { EditRequest, GenerateRequest, GenerateResult, ImageProvider } from "./index";

const POLLINATIONS_GENERATE_MODEL = "flux";
const POLLINATIONS_BASE_URL = "https://image.pollinations.ai/prompt";
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 1500;
const REQUEST_TIMEOUT_MS = 60000;

// 1. sanitizePrompt: handle ALL quoted phrases, not just the first one.
export function sanitizePrompt(prompt: string): { cleaned: string; hasExactText: boolean } {
  let cleaned = prompt
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Extract ALL quoted text segments (global flag), e.g. "OPEN", "CAFE"
  const quoteMatches = [...cleaned.matchAll(/["']([^"']+)["']/g)].map((m) => m[1].trim());

  if (quoteMatches.length > 0) {
    if (!/typography|font|legible|spelling/i.test(cleaned)) {
      const textList = quoteMatches.map((t) => `"${t}"`).join(" and ");
      cleaned = `${cleaned}, featuring clean high-contrast bold typography that clearly and correctly spells ${textList}, crisp legible sans-serif font, sharp edges, 8k resolution, professional signage`;
    }
    return { cleaned, hasExactText: true };
  }

  const hasTextWord = /\b(?:text|written|word|sign|logo|brand)\b/i.test(cleaned);
  if (hasTextWord && !/typography|legible/i.test(cleaned)) {
    cleaned = `${cleaned}, sharp clear legible typography, high resolution`;
  }

  return { cleaned, hasExactText: false };
}

// 2. buildPollinationsUrl: disable "enhance" when exact text is required,
//    and bump resolution for text-heavy prompts (more pixels = clearer letters).
export function buildPollinationsUrl(prompt: string, width: number, height: number, seed?: number): string {
  const { cleaned, hasExactText } = sanitizePrompt(prompt);
  const encodedPrompt = encodeURIComponent(cleaned);
  const randomSeed = seed ?? Math.floor(Math.random() * 10000000);

  // Boost resolution for text-heavy prompts — text renders more legibly
  // with more pixels to work with. Cap to avoid excessive request size.
  const finalWidth = hasExactText ? Math.min(width * 1.25, 1536) : width;
  const finalHeight = hasExactText ? Math.min(height * 1.25, 1536) : height;

  // enhance=true runs your prompt through an LLM rewrite before generation.
  // Good for creative scenes, bad for literal text — the LLM can paraphrase
  // or drop your exact quoted string. Disable it whenever exact text matters.
  const enhanceParam = hasExactText ? "false" : "true";

  return `${POLLINATIONS_BASE_URL}/${encodedPrompt}?width=${Math.round(finalWidth)}&height=${Math.round(finalHeight)}&model=${POLLINATIONS_GENERATE_MODEL}&nologo=true&seed=${randomSeed}&enhance=${enhanceParam}`;
}

export class PollinationsProvider implements ImageProvider {
  async generate(request: GenerateRequest): Promise<GenerateResult> {
    const width = request.aspectRatio === "16:9" ? 1600 : request.aspectRatio === "4:3" ? 1024 : 1024;
    const height = request.aspectRatio === "16:9" ? 900 : request.aspectRatio === "4:3" ? 768 : 1024;

    const url = buildPollinationsUrl(request.prompt, width, height);

    console.info(`[PollinationsProvider] Requesting FLUX generation: width=${width}, height=${height}, url=${url}`);
    
    const response = await fetchWithRetry(url);
    const arrayBuffer = await response.arrayBuffer();
    const bytes = await sharp(Buffer.from(arrayBuffer)).png().toBuffer();
    const metadata = await sharp(bytes).metadata();

    return {
      contentType: "image/png",
      bytes: new Uint8Array(bytes),
      width: metadata.width ?? width,
      height: metadata.height ?? height,
      model: `pollinations-${POLLINATIONS_GENERATE_MODEL}`,
    };
  }

  /**
   * Fallback prompt-based edit implementation when direct Colab inpainting is unavailable.
   */
  async edit(request: EditRequest): Promise<GenerateResult> {
    const composed = composeEditPrompt(request.originalPrompt, request.prompt);
    console.info(`[PollinationsProvider] Context-aware generation fallback with prompt: "${composed}"`);
    return this.generate({
      prompt: composed,
      aspectRatio: request.width / request.height >= 1.5 ? "16:9" : "1:1",
    });
  }
}

// ---------------------------------------------------------------------------
// Retry helper with timeout & connection error handling
// ---------------------------------------------------------------------------

async function fetchWithRetry(url: string): Promise<Response> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    let response: Response;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      
      response = await fetch(url, {
        method: "GET",
        signal: controller.signal,
        headers: {
          Accept: "image/png,image/jpeg,image/*",
        },
      });
      clearTimeout(timeoutId);
    } catch (error) {
      if (attempt === MAX_ATTEMPTS) {
        throw new Error(
          `Pollinations connection failed after ${MAX_ATTEMPTS} attempts: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      console.warn(
        `[PollinationsProvider] Retrying after network/timeout error (attempt ${attempt + 1}/${MAX_ATTEMPTS})...`,
      );
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      continue;
    }

    if (response.ok) return response;

    if (
      ![408, 425, 429, 500, 502, 503, 504].includes(response.status) ||
      attempt === MAX_ATTEMPTS
    ) {
      throw new Error(`Pollinations API returned HTTP ${response.status}`);
    }

    console.warn(
      `[PollinationsProvider] Retrying transient HTTP ${response.status} (attempt ${attempt + 1}/${MAX_ATTEMPTS})...`,
    );
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  }
  throw new Error("Pollinations request exhausted retry attempts.");
}

// ---------------------------------------------------------------------------
// Prompt helpers
// ---------------------------------------------------------------------------

const SCENE_JOINERS = /\s+(?:on|in|at|beside|near|with|under|over|against|by|from|inside|outside|next to)\b/i;

export function composeEditPrompt(
  originalPrompt: string | null | undefined,
  editPrompt: string,
): string {
  const original = originalPrompt?.trim();
  const edit = editPrompt.trim().replace(/[.!?]+$/, "");
  if (!original || !edit) return edit || original || "image";

  const originalSubject = getSubjectPhrase(original);
  const editSubject = getSubjectPhrase(edit);
  if (originalSubject && editSubject) {
    const sceneContext = original.slice(originalSubject.length).trim();
    return `${editSubject}${sceneContext ? ` ${sceneContext}` : ""}`.replace(/\s+/g, " ").trim();
  }

  const context = original.split(SCENE_JOINERS)[1]?.trim();
  return context ? `${edit}, ${context}` : edit;
}

function getSubjectPhrase(prompt: string): string | null {
  const match = prompt.match(
    new RegExp(`^(?:a|an|the)\\s+.+?(?=${SCENE_JOINERS.source}|$)`, "i"),
  );
  return match?.[0]?.trim() ?? null;
}