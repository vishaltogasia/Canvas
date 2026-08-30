import sharp from "sharp";
import type { EditRequest, GenerateResult } from "./index";

export interface ColabInpaintOptions {
  backendUrl?: string;
  numInferenceSteps?: number;
  guidanceScale?: number;
  timeoutMs?: number;
}

export class ColabInpaintProvider {
  private backendUrl: string;
  private numInferenceSteps: number;
  private guidanceScale: number;
  private timeoutMs: number;

  constructor(options?: ColabInpaintOptions) {
    this.backendUrl = (
      options?.backendUrl ??
      process.env.COLAB_BACKEND_URL ??
      ""
    ).replace(/\/+$/, "");
    this.numInferenceSteps = options?.numInferenceSteps ?? 25;
    this.guidanceScale = options?.guidanceScale ?? 7.5;
    this.timeoutMs = options?.timeoutMs ?? 90000;
  }

  isConfigured(): boolean {
    return Boolean(this.backendUrl && this.backendUrl.trim().length > 0);
  }

  getBackendUrl(): string {
    return this.backendUrl;
  }

  setBackendUrl(url: string) {
    this.backendUrl = url.replace(/\/+$/, "");
  }

  async edit(request: EditRequest): Promise<GenerateResult> {
    if (!this.isConfigured()) {
      throw new Error(
        "Colab inpainting backend URL is not configured. Set COLAB_BACKEND_URL or provide it in settings.",
      );
    }

    // 1. Prepare RGB source image buffer
    const sourcePng = await sharp(Buffer.from(request.sourceBytes))
      .removeAlpha()
      .png()
      .toBuffer();

    // 2. Prepare Grayscale / Binary mask buffer (white = edit area [255], black = keep area [0])
    let maskPng: Buffer;
    if (request.maskBytes && request.maskBytes.length > 0) {
      maskPng = await sharp(Buffer.from(request.maskBytes))
        .grayscale()
        .png()
        .toBuffer();
    } else {
      maskPng = await buildBinaryMaskFromBbox(request.width, request.height, request.bbox);
    }

    // 3. Encode to Base64 strings
    const imageBase64 = sourcePng.toString("base64");
    const maskBase64 = maskPng.toString("base64");

    // 4. Send POST request to {COLAB_BACKEND_URL}/inpaint
    const endpoint = `${this.backendUrl}/inpaint`;
    console.info(`[ColabInpaintProvider] Sending inpaint request to: ${endpoint}`);

    const payload = {
      prompt: request.prompt,
      image_base64: imageBase64,
      mask_base64: maskBase64,
      num_inference_steps: this.numInferenceSteps,
      guidance_scale: this.guidanceScale,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "ngrok-skip-browser-warning": "true",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error(
          `Colab inpainting request timed out after ${this.timeoutMs / 1000}s. Ensure your Colab GPU server is active.`,
        );
      }
      throw new Error(
        `Failed to connect to Colab inpainting backend at ${this.backendUrl}: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(
        `Colab inpainting backend returned HTTP ${response.status}: ${errorText.slice(0, 300)}`,
      );
    }

    // 5. Parse response JSON
    const data = (await response.json()) as {
      status?: string;
      image_base64?: string;
      error?: string;
    };

    if (!data.image_base64 || data.status !== "success") {
      throw new Error(
        data.error || "Colab inpainting backend did not return a valid result.",
      );
    }

    // 6. Decode Base64 result to PNG bytes
    let rawB64 = data.image_base64;
    if (rawB64.includes(",")) {
      rawB64 = rawB64.split(",")[1];
    }
    const decodedBytes = Buffer.from(rawB64, "base64");
    const normalizedPng = await sharp(decodedBytes).png().toBuffer();
    const metadata = await sharp(normalizedPng).metadata();

    return {
      contentType: "image/png",
      bytes: new Uint8Array(normalizedPng),
      width: metadata.width ?? request.width,
      height: metadata.height ?? request.height,
      model: "colab-sd-inpainting",
    };
  }
}

/**
 * Builds a Grayscale/Binary mask:
 * - Inside bbox: white (255) -> edit area
 * - Outside bbox: black (0) -> keep area
 */
async function buildBinaryMaskFromBbox(
  width: number,
  height: number,
  bbox: { x: number; y: number; width: number; height: number },
): Promise<Buffer> {
  const raw = Buffer.alloc(width * height);
  const x0 = Math.max(0, Math.round(bbox.x));
  const y0 = Math.max(0, Math.round(bbox.y));
  const x1 = Math.min(width, Math.round(bbox.x + bbox.width));
  const y1 = Math.min(height, Math.round(bbox.y + bbox.height));

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const i = py * width + px;
      const inRegion = px >= x0 && px < x1 && py >= y0 && py < y1;
      raw[i] = inRegion ? 255 : 0;
    }
  }

  return sharp(raw, { raw: { width, height, channels: 1 } }).png().toBuffer();
}
