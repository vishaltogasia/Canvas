import sharp from "sharp";
import type { EditRequest, GenerateRequest, GenerateResult, ImageProvider } from "./index";

const HF_MODEL = "black-forest-labs/FLUX.1-Fill";
const HF_GENERATE_MODEL = "black-forest-labs/FLUX.1-dev";
const HF_ENDPOINT = "https://router.huggingface.co/v1/images/generations";

type HuggingFaceImageResponse = {
  data?: Array<{ b64_json?: string; url?: string; image?: string; content?: string } | string>;
  images?: Array<string | { url?: string; b64_json?: string; image?: string; content?: string }>;
  output?: string | Array<string | { url?: string; b64_json?: string; image?: string; content?: string }>;
  image?: string | { url?: string; b64_json?: string; image?: string; content?: string };
};

export class FluxFillProvider implements ImageProvider {
  constructor(
    private readonly apiToken: string,
    private readonly endpoint: string = HF_ENDPOINT,
  ) {}

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    const response = await fetch(this.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: HF_GENERATE_MODEL,
        prompt: request.prompt,
        width: request.aspectRatio === "16:9" ? 1600 : 1024,
        height: request.aspectRatio === "16:9" ? 900 : 1024,
      }),
    });

    if (!response.ok) {
      throw new Error(`FLUX.1 generation failed with status ${response.status}.`);
    }

    const body = (await response.json()) as HuggingFaceImageResponse;
    const bytes = await this.extractBytesFromResponse(body);
    const { width, height } = inferDimensionsFromBody(body, request.aspectRatio === "16:9" ? { width: 1600, height: 900 } : { width: 1024, height: 1024 });

    return {
      contentType: "image/png",
      bytes,
      width,
      height,
      model: HF_GENERATE_MODEL,
    };
  }

  async edit(request: EditRequest): Promise<GenerateResult> {
    const maskBytes = request.maskBytes ?? createMaskFromBbox(request.width, request.height, request.bbox);
    const formData = await this.buildRequestForm({
      prompt: request.prompt,
      sourceBytes: request.sourceBytes,
      maskBytes,
      width: request.width,
      height: request.height,
    });

    const response = await fetch(this.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
      },
      body: formData,
    });

    if (!response.ok) {
      throw new Error(`FLUX.1 Fill request failed with status ${response.status}.`);
    }

    const body = (await response.json()) as HuggingFaceImageResponse;
    const outputBytes = await this.extractBytesFromResponse(body);
    const cropped = await cropToBbox(outputBytes, request.bbox);

    return {
      contentType: "image/png",
      bytes: cropped,
      width: request.bbox.width,
      height: request.bbox.height,
      model: HF_MODEL,
    };
  }

  async buildRequestForm(data: {
    prompt: string;
    sourceBytes: Uint8Array;
    maskBytes: Uint8Array;
    width: number;
    height: number;
  }): Promise<FormData> {
    const form = new FormData();
    const sourceBuffer = new ArrayBuffer(data.sourceBytes.length);
    new Uint8Array(sourceBuffer).set(data.sourceBytes);
    const maskBuffer = new ArrayBuffer(data.maskBytes.length);
    new Uint8Array(maskBuffer).set(data.maskBytes);

    form.append("model", HF_MODEL);
    form.append("prompt", data.prompt);
    form.append("image", new Blob([sourceBuffer], { type: "image/png" }), "source.png");
    form.append("mask", new Blob([maskBuffer], { type: "image/png" }), "mask.png");
    form.append("width", String(data.width));
    form.append("height", String(data.height));
    return form;
  }

  private async extractBytesFromResponse(body: HuggingFaceImageResponse): Promise<Uint8Array> {
    const candidate =
      firstStringValue(body.data) ??
      firstStringValue(body.images) ??
      firstStringValue(body.output) ??
      firstStringValue(body.image);

    if (!candidate) {
      throw new Error("FLUX.1 Fill response did not include an image payload.");
    }

    const bytes = await decodeImageCandidate(candidate);
    if (!bytes || bytes.byteLength === 0) {
      throw new Error("FLUX.1 Fill returned an empty image payload.");
    }

    return bytes;
  }
}

function firstStringValue(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return null;

  if (Array.isArray(value)) {
    for (const item of value) {
      const candidate = firstStringValue(item);
      if (candidate) return candidate;
    }
    return null;
  }

  const entry = value as Record<string, unknown>;
  if (typeof entry.b64_json === "string") return entry.b64_json;
  if (typeof entry.url === "string") return entry.url;
  if (typeof entry.image === "string") return entry.image;
  if (typeof entry.content === "string") return entry.content;
  if (typeof entry.data === "string") return entry.data;

  for (const nested of Object.values(entry)) {
    const candidate = firstStringValue(nested);
    if (candidate) return candidate;
  }

  return null;
}

async function decodeImageCandidate(value: string): Promise<Uint8Array | null> {
  if (value.startsWith("data:")) {
    return decodeDataUrl(value);
  }

  if (/^https?:\/\//i.test(value)) {
    const response = await fetch(value);
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  }

  try {
    return new Uint8Array(Buffer.from(value, "base64"));
  } catch {
    return null;
  }
}

function decodeDataUrl(value: string): Uint8Array | null {
  const encoded = value.split(",")[1];
  if (!encoded) return null;
  return new Uint8Array(Buffer.from(encoded, "base64"));
}

function inferDimensionsFromBody(body: HuggingFaceImageResponse, fallback: { width: number; height: number }) {
  const raw = firstStringValue(body);
  if (!raw) return fallback;
  return fallback;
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
