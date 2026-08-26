import sharp from "sharp";
import { Client, handle_file } from "@gradio/client";
import { readFile } from "node:fs/promises";
import { MockImageProvider, type EditRequest, type GenerateRequest, type GenerateResult, type ImageProvider } from "./index";

const HF_MODEL = "black-forest-labs/FLUX.1-Fill-dev";
const HF_GENERATE_MODEL = "black-forest-labs/FLUX.1-dev";
const MAX_GRADIO_ATTEMPTS = 3;
const GRADIO_RETRY_DELAY_MS = 4000;

export class FluxFillProvider implements ImageProvider {
  constructor(
    private readonly apiToken: string,
    private readonly allowMockFallback = true,
  ) {}

  private readonly fallback = new MockImageProvider();

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    try {
      const width = request.aspectRatio === "16:9" ? 1600 : 1024;
      const height = request.aspectRatio === "16:9" ? 900 : 1024;
      const result = await withGradioRetry("generation", async () => {
        const client = await Client.connect(HF_GENERATE_MODEL, { token: this.apiToken as `hf_${string}` });
        return client.predict("/infer", {
          prompt: request.prompt,
          width,
          height,
          seed: 0,
          randomize_seed: true,
          guidance_scale: 30,
          num_inference_steps: 28,
        });
      });

      const imageBytes = await extractImageBytesFromGradioResult(result);
      return {
        contentType: "image/png",
        bytes: imageBytes,
        width,
        height,
        model: HF_GENERATE_MODEL,
      };
    } catch (error) {
      console.warn("[FluxFillProvider] Falling back to mock generation.", error);
      if (!this.allowMockFallback) throw error;
      return this.fallback.generate(request);
    }
  }

  async edit(request: EditRequest): Promise<GenerateResult> {
    try {
      const normalizedSource = await sharp(request.sourceBytes).png().toBuffer();
      const sourceFile = new File([toArrayBuffer(normalizedSource)], "source.png", { type: "image/png" });
      const maskBytes = request.maskBytes ?? createMaskFromBbox(request.width, request.height, request.bbox);
      const normalizedMask = await sharp(maskBytes, { raw: { width: request.width, height: request.height, channels: 4 } }).png().toBuffer();
      const maskFile = new File([toArrayBuffer(normalizedMask)], "mask.png", { type: "image/png" });

      const result = await withGradioRetry("edit", async () => {
        const client = await Client.connect(HF_MODEL, { token: this.apiToken as `hf_${string}` });
        return client.predict("/infer", {
          edit_images: {
            background: handle_file(sourceFile),
            layers: [handle_file(maskFile)],
            composite: null,
            id: null,
          },
          prompt: request.prompt,
          seed: 0,
          randomize_seed: true,
          width: request.width,
          height: request.height,
          guidance_scale: 30,
          num_inference_steps: 28,
        });
      });

      const outputBytes = await extractImageBytesFromGradioResult(result);
      const cropped = await cropToBbox(outputBytes, request.bbox);
      const fullImage = await sharp(request.sourceBytes)
        .composite([{ input: Buffer.from(cropped), left: Math.round(request.bbox.x), top: Math.round(request.bbox.y) }])
        .png()
        .toBuffer();

      return {
        contentType: "image/png",
        bytes: new Uint8Array(fullImage),
        width: request.width,
        height: request.height,
        model: HF_MODEL,
      };
    } catch (error) {
      console.warn("[FluxFillProvider] Falling back to mock edit.", error);
      if (!this.allowMockFallback) throw error;
      return this.fallback.edit(request);
    }
  }

  async buildRequestForm(data: {
    prompt: string;
    sourceBytes: Uint8Array;
    maskBytes: Uint8Array;
    width: number;
    height: number;
  }): Promise<FormData> {
    const form = new FormData();
    form.append("model", HF_MODEL);
    form.append("prompt", data.prompt);
    form.append("image", new Blob([toArrayBuffer(data.sourceBytes)], { type: "image/png" }), "source.png");
    form.append("mask", new Blob([toArrayBuffer(data.maskBytes)], { type: "image/png" }), "mask.png");
    form.append("width", String(data.width));
    form.append("height", String(data.height));
    return form;
  }
}

async function withGradioRetry<T>(operation: string, callback: () => Promise<T>): Promise<T> {
  for (let attempt = 1; attempt <= MAX_GRADIO_ATTEMPTS; attempt += 1) {
    try {
      return await callback();
    } catch (error) {
      if (!isRetryableGradioError(error) || attempt === MAX_GRADIO_ATTEMPTS) throw error;
      console.warn(`[FluxFillProvider] Retrying ${operation} after Gradio error (attempt ${attempt + 1}/${MAX_GRADIO_ATTEMPTS}).`);
      await new Promise((resolve) => setTimeout(resolve, GRADIO_RETRY_DELAY_MS));
    }
  }
  throw new Error(`FLUX ${operation} exhausted its retry attempts.`);
}

function isRetryableGradioError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { type?: unknown; stage?: unknown };
  return candidate.type === "status" && candidate.stage === "error";
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function extractImageBytesFromGradioResult(result: any): Promise<Uint8Array> {
  const output = Array.isArray(result?.data) ? result.data[0] : result?.data ?? result;
  const candidate = Array.isArray(output) ? output[0] : output;

  if (!candidate) {
    throw new Error("FLUX Space response did not include an image payload.");
  }

  if (typeof candidate === "string") {
    if (candidate.startsWith("data:")) {
      const encoded = candidate.split(",")[1];
      if (!encoded) throw new Error("Invalid data URL returned by FLUX Space.");
      return new Uint8Array(Buffer.from(encoded, "base64"));
    }
    if (/^https?:\/\//i.test(candidate)) {
      const response = await fetch(candidate);
      if (!response.ok) throw new Error(`Could not fetch FLUX image URL: ${candidate}`);
      return new Uint8Array(await response.arrayBuffer());
    }
    return new Uint8Array(await readFile(candidate));
  }

  if (candidate.url) {
    const response = await fetch(candidate.url);
    if (!response.ok) throw new Error(`Could not fetch FLUX image URL: ${candidate.url}`);
    return new Uint8Array(await response.arrayBuffer());
  }

  if (candidate.path) {
    return new Uint8Array(await readFile(candidate.path));
  }

  if (candidate.b64_json) {
    return new Uint8Array(Buffer.from(candidate.b64_json, "base64"));
  }

  if (candidate.image) {
    if (typeof candidate.image === "string") {
      if (candidate.image.startsWith("data:")) {
        const encoded = candidate.image.split(",")[1];
        if (!encoded) throw new Error("Invalid image data URL returned by FLUX Space.");
        return new Uint8Array(Buffer.from(encoded, "base64"));
      }
      return new Uint8Array(Buffer.from(candidate.image, "base64"));
    }
  }

  throw new Error("Unexpected FLUX Space result shape; inspect result.data and update parser.");
}

async function cropToBbox(sourceBytes: Uint8Array, bbox: { x: number; y: number; width: number; height: number }): Promise<Uint8Array> {
  const image = sharp(sourceBytes);
  const metadata = await image.metadata();
  const width = metadata.width ?? Math.max(1, Math.round(bbox.width));
  const height = metadata.height ?? Math.max(1, Math.round(bbox.height));

  const left = Math.max(0, Math.round(bbox.x));
  const top = Math.max(0, Math.round(bbox.y));
  const cropWidth = Math.min(Math.max(1, Math.round(bbox.width)), width - left);
  const cropHeight = Math.min(Math.max(1, Math.round(bbox.height)), height - top);

  return new Uint8Array(
    await image
      .extract({ left, top, width: cropWidth, height: cropHeight })
      .png()
      .toBuffer(),
  );
}

function createMaskFromBbox(width: number, height: number, bbox: { x: number; y: number; width: number; height: number }): Uint8Array {
  const buffer = Buffer.alloc(width * height * 4);
  const xStart = Math.max(0, Math.round(bbox.x));
  const yStart = Math.max(0, Math.round(bbox.y));
  const xEnd = Math.min(width, Math.round(bbox.x + bbox.width));
  const yEnd = Math.min(height, Math.round(bbox.y + bbox.height));

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const inRegion = x >= xStart && x < xEnd && y >= yStart && y < yEnd;
      buffer[index] = inRegion ? 255 : 0;
      buffer[index + 1] = inRegion ? 255 : 0;
      buffer[index + 2] = inRegion ? 255 : 0;
      buffer[index + 3] = 255;
    }
  }

  return new Uint8Array(buffer);
}
