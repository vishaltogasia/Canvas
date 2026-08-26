export interface GenerateRequest {
  prompt: string;
  aspectRatio: string;
}

export interface GenerateResult {
  contentType: "image/png" | "image/svg+xml";
  bytes: Uint8Array;
  width: number;
  height: number;
  model: string;
}

/**
 * FLUX.1 Fill inpainting contract.
 *
 * - sourceBytes: the source image to edit
 * - maskBytes: the inpainting mask (white = keep or fill area depending on model, black = untouched)
 * - prompt: text instruction for the edit
 * - bbox: optional crop box for the edited region returned by the provider
 */
export interface EditRequest {
  prompt: string;
  originalPrompt?: string | null;
  sourceBytes: Uint8Array;
  maskBytes?: Uint8Array;
  width: number;
  height: number;
  bbox: { x: number; y: number; width: number; height: number };
}

export interface ImageProvider {
  generate(request: GenerateRequest): Promise<GenerateResult>;
  edit(request: EditRequest): Promise<GenerateResult>;
}

export class MockImageProvider implements ImageProvider {
  async generate(request: GenerateRequest): Promise<GenerateResult> {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const dimensions = request.aspectRatio === "16:9" ? { width: 1600, height: 900 } : { width: 1024, height: 1024 };
    const escapedPrompt = request.prompt.replace(/[<>&"']/g, (character) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[character] ?? character);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${dimensions.width}" height="${dimensions.height}" viewBox="0 0 ${dimensions.width} ${dimensions.height}"><defs><linearGradient id="sky" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#d8f36a"/><stop offset="1" stop-color="#8aa59a"/></linearGradient></defs><rect width="100%" height="100%" fill="#17211f"/><rect x="40" y="40" width="${dimensions.width - 80}" height="${dimensions.height - 80}" rx="24" fill="url(#sky)"/><circle cx="${dimensions.width * 0.72}" cy="${dimensions.height * 0.3}" r="${Math.min(dimensions.width, dimensions.height) * 0.12}" fill="#f4f1e9" opacity=".86"/><text x="90" y="${dimensions.height - 150}" fill="#17211f" font-family="sans-serif" font-size="52" font-weight="700">Canvas mock image</text><text x="90" y="${dimensions.height - 90}" fill="#17211f" font-family="monospace" font-size="24">${escapedPrompt.slice(0, 100)}</text></svg>`;
    return { contentType: "image/svg+xml", bytes: new TextEncoder().encode(svg), ...dimensions, model: "mock-v1" };
  }
  async edit(request: EditRequest): Promise<GenerateResult> {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const escapedPrompt = request.prompt.replace(/[<>&"']/g, (character) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[character] ?? character);
    const { bbox } = request;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${request.width}" height="${request.height}" viewBox="0 0 ${request.width} ${request.height}"><rect width="100%" height="100%" fill="#17211f"/><rect x="40" y="40" width="${request.width - 80}" height="${request.height - 80}" rx="24" fill="#8aa59a"/><rect x="${bbox.x}" y="${bbox.y}" width="${bbox.width}" height="${bbox.height}" fill="#d8f36a" opacity=".8"/><text x="90" y="${request.height - 150}" fill="#f4f1e9" font-family="sans-serif" font-size="52" font-weight="700">Canvas mock edit</text><text x="90" y="${request.height - 90}" fill="#d8f36a" font-family="monospace" font-size="24">${escapedPrompt.slice(0, 100)}</text></svg>`;
    return { contentType: "image/svg+xml", bytes: new TextEncoder().encode(svg), width: request.width, height: request.height, model: "mock-v1-edit" };
  }
}

export { createImageProvider } from "./config";
export type { FluxFillProvider } from "./flux-fill";
export { PollinationsProvider } from "./pollinations";
