import sharp from "sharp";
import type { EditRequest, GenerateRequest, GenerateResult, ImageProvider } from "./index";

const POLLINATIONS_GENERATE_MODEL = "pollinations-flux";
const POLLINATIONS_EDIT_MODEL = "p-image-edit";
const POLLINATIONS_GENERATE_URL = "https://image.pollinations.ai/prompt";
const POLLINATIONS_EDIT_URL = "https://image.pollinations.ai/v1/images/edits";
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 1500;

export class PollinationsProvider implements ImageProvider {
  async generate(request: GenerateRequest): Promise<GenerateResult> {
    const url = new URL(`${POLLINATIONS_GENERATE_URL}/${encodeURIComponent(request.prompt)}`);
    url.searchParams.set("model", POLLINATIONS_GENERATE_MODEL);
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
      model: POLLINATIONS_GENERATE_MODEL,
    };
  }

  /**
   * Inpainting edit via Pollinations /v1/images/edits with the p-image-edit model.
   *
   * Mask convention (OpenAI-compatible):
   *   - Transparent pixels (alpha = 0)  → region to edit   (the user's selection)
   *   - Opaque pixels     (alpha = 255) → region to preserve (everything else)
   *
   * The mask is derived from the bbox in original-image pixel coordinates,
   * so no coordinate conversion is needed here — processEdit() already converts
   * canvas display coords → source image pixels before storing the selection.
   */
  async edit(request: EditRequest): Promise<GenerateResult> {
    // Normalise source to PNG regardless of whether it is PNG/SVG/WEBP
    const sourcePng = await sharp(Buffer.from(request.sourceBytes)).png().toBuffer();

    // Build the inpainting mask in original-image dimensions
    const maskPng = await buildInpaintingMask(request.width, request.height, request.bbox);

    const form = new FormData();
    form.append("model", POLLINATIONS_EDIT_MODEL);
    form.append("prompt", request.prompt);
    form.append("image", new Blob([new Uint8Array(sourcePng)], { type: "image/png" }), "image.png");
    form.append("mask", new Blob([new Uint8Array(maskPng)], { type: "image/png" }), "mask.png");
    form.append("n", "1");
    form.append("size", `${request.width}x${request.height}`);

    console.info("[PollinationsProvider] Serving inpainting edit request via p-image-edit.");

    let response: Response;
    try {
      response = await fetch(POLLINATIONS_EDIT_URL, { method: "POST", body: form });
    } catch (error) {
      throw new Error(
        `Pollinations inpainting request failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(
        `Pollinations inpainting API returned HTTP ${response.status}: ${text.slice(0, 300)}`,
      );
    }

    // The API may return the image directly (image/*) or as an OpenAI-compatible JSON envelope
    const contentType = response.headers.get("content-type") ?? "";
    let imageBytes: Uint8Array;

    if (contentType.startsWith("image/")) {
      imageBytes = new Uint8Array(await response.arrayBuffer());
    } else {
      const result = (await response.json()) as {
        data?: Array<{ url?: string; b64_json?: string }>;
      };
      const item = result?.data?.[0];
      if (!item) {
        throw new Error("Pollinations inpainting API returned no image data.");
      }
      if (item.url) {
        const imgRes = await fetch(item.url);
        if (!imgRes.ok) {
          throw new Error(`Could not fetch edited image from Pollinations: HTTP ${imgRes.status}`);
        }
        imageBytes = new Uint8Array(await imgRes.arrayBuffer());
      } else if (item.b64_json) {
        imageBytes = new Uint8Array(Buffer.from(item.b64_json, "base64"));
      } else {
        throw new Error(
          "Pollinations inpainting API returned neither a URL nor base64 image data.",
        );
      }
    }

    // Ensure the output is normalised to PNG
    const pngBytes = new Uint8Array(
      await sharp(Buffer.from(imageBytes)).png().toBuffer(),
    );
    const metadata = await sharp(Buffer.from(pngBytes)).metadata();

    return {
      contentType: "image/png",
      bytes: pngBytes,
      width: metadata.width ?? request.width,
      height: metadata.height ?? request.height,
      model: POLLINATIONS_EDIT_MODEL,
    };
  }
}

// ---------------------------------------------------------------------------
// Mask builder
// ---------------------------------------------------------------------------

/**
 * Builds a PNG mask for the Pollinations/OpenAI inpainting convention:
 *   - Pixels INSIDE  the bbox → transparent (alpha = 0)  → the model edits here
 *   - Pixels OUTSIDE the bbox → opaque white (alpha = 255) → the model preserves these
 *
 * The mask dimensions exactly match the source image dimensions.
 */
async function buildInpaintingMask(
  width: number,
  height: number,
  bbox: { x: number; y: number; width: number; height: number },
): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 4);
  const x0 = Math.max(0, Math.round(bbox.x));
  const y0 = Math.max(0, Math.round(bbox.y));
  const x1 = Math.min(width, Math.round(bbox.x + bbox.width));
  const y1 = Math.min(height, Math.round(bbox.y + bbox.height));

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const i = (py * width + px) * 4;
      const inRegion = px >= x0 && px < x1 && py >= y0 && py < y1;
      raw[i] = 255;   // R – white
      raw[i + 1] = 255; // G – white
      raw[i + 2] = 255; // B – white
      raw[i + 3] = inRegion ? 0 : 255; // A: 0 = transparent (edit here), 255 = opaque (preserve)
    }
  }

  return sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

// ---------------------------------------------------------------------------
// Retry helper (used by generate only)
// ---------------------------------------------------------------------------

async function fetchWithRetry(url: URL): Promise<Response> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url);
    } catch (error) {
      if (attempt === MAX_ATTEMPTS) throw error;
      console.warn(
        `[PollinationsProvider] Retrying image request after network failure (attempt ${attempt + 1}/${MAX_ATTEMPTS}).`,
      );
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      continue;
    }
    if (response.ok) return response;
    if (
      ![408, 425, 429, 500, 502, 503, 504].includes(response.status) ||
      attempt === MAX_ATTEMPTS
    ) {
      throw new Error(`Pollinations image request failed: ${response.status}`);
    }
    console.warn(
      `[PollinationsProvider] Retrying transient HTTP ${response.status} (attempt ${attempt + 1}/${MAX_ATTEMPTS}).`,
    );
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  }
  throw new Error("Pollinations request exhausted its retry attempts.");
}

// ---------------------------------------------------------------------------
// Prompt helpers – kept for backward compatibility / tests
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
