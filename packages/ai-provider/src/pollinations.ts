import sharp from "sharp";
import type { EditRequest, GenerateRequest, GenerateResult, ImageProvider } from "./index";

const POLLINATIONS_MODEL = "pollinations-flux";
const POLLINATIONS_URL = "https://image.pollinations.ai/prompt";
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 1500;

export class PollinationsProvider implements ImageProvider {
  async generate(request: GenerateRequest): Promise<GenerateResult> {
    const url = new URL(`${POLLINATIONS_URL}/${encodeURIComponent(request.prompt)}`);
    url.searchParams.set("model", POLLINATIONS_MODEL);
    url.searchParams.set("nologo", "true");
    url.searchParams.set("width", request.aspectRatio === "16:9" ? "1600" : "1024");
    url.searchParams.set("height", request.aspectRatio === "16:9" ? "900" : "1024");

    console.info("[PollinationsProvider] Serving generation request.");
    const response = await fetchWithRetry(url);
    const bytes = await sharp(Buffer.from(await response.arrayBuffer())).png().toBuffer();
    const metadata = await sharp(bytes).metadata();
    return {
      contentType: "image/png",
      bytes: new Uint8Array(bytes),
      width: metadata.width ?? (request.aspectRatio === "16:9" ? 1600 : 1024),
      height: metadata.height ?? (request.aspectRatio === "16:9" ? 900 : 1024),
      model: POLLINATIONS_MODEL,
    };
  }

  async edit(request: EditRequest): Promise<GenerateResult> {
    const combinedPrompt = composeEditPrompt(request.originalPrompt, request.prompt);
    console.info("[PollinationsProvider] Serving edit via combined-prompt regeneration.");
    return this.generate({ prompt: combinedPrompt, aspectRatio: request.width / request.height >= 1.5 ? "16:9" : "1:1" });
  }
}

const SCENE_JOINERS = /\s+(?:on|in|at|beside|near|with|under|over|against|by|from|inside|outside|next to)\b/i;

export function composeEditPrompt(originalPrompt: string | null | undefined, editPrompt: string): string {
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
  const match = prompt.match(new RegExp(`^(?:a|an|the)\\s+.+?(?=${SCENE_JOINERS.source}|$)`, "i"));
  return match?.[0]?.trim() ?? null;
}

async function fetchWithRetry(url: URL): Promise<Response> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url);
    } catch (error) {
      if (attempt === MAX_ATTEMPTS) throw error;
      console.warn(`[PollinationsProvider] Retrying image request after network failure (attempt ${attempt + 1}/${MAX_ATTEMPTS}).`);
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      continue;
    }
    if (response.ok) return response;
    if (![408, 425, 429, 500, 502, 503, 504].includes(response.status) || attempt === MAX_ATTEMPTS) throw new Error(`Pollinations image request failed: ${response.status}`);
    console.warn(`[PollinationsProvider] Retrying transient HTTP ${response.status} (attempt ${attempt + 1}/${MAX_ATTEMPTS}).`);
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  }
  throw new Error("Pollinations request exhausted its retry attempts.");
}
