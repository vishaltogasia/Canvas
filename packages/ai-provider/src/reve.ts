import type { EditRequest, GenerateRequest, GenerateResult, ImageProvider } from "./index";

type ReveResponse = { imageUrl?: string; image_url?: string; image?: string; url?: string; model?: string; width?: number; height?: number };

export class ReveProvider implements ImageProvider {
  constructor(private readonly apiKey: string, private readonly endpoint: string) {}

  generate(request: GenerateRequest) {
    return this.request({ operation: "generate", prompt: request.prompt, aspectRatio: request.aspectRatio });
  }

  edit(request: EditRequest) {
    return this.request({ operation: "edit", prompt: request.prompt, image: `data:application/octet-stream;base64,${Buffer.from(request.sourceBytes).toString("base64")}`, mask: request.bbox, width: request.width, height: request.height });
  }

  private async request(payload: Record<string, unknown>): Promise<GenerateResult> {
    const response = await fetch(this.endpoint, { method: "POST", headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(payload) });
    if (!response.ok) throw new Error(`Reve request failed with status ${response.status}.`);
    const body = await response.json() as ReveResponse;
    const image = body.imageUrl ?? body.image_url ?? body.url ?? body.image;
    if (!image) throw new Error("Reve response did not include an image.");
    const imageResponse = image.startsWith("data:") ? null : await fetch(image);
    const bytes = image.startsWith("data:") ? decodeDataUrl(image) : imageResponse && new Uint8Array(await imageResponse.arrayBuffer());
    if (!bytes || bytes.byteLength === 0) throw new Error("Reve returned an empty image.");
    return { contentType: "image/svg+xml", bytes, width: body.width ?? 1024, height: body.height ?? 1024, model: body.model ?? "reve" };
  }
}

function decodeDataUrl(value: string) {
  const encoded = value.split(",")[1];
  return encoded ? new Uint8Array(Buffer.from(encoded, "base64")) : null;
}