import { MockImageProvider, type ImageProvider } from "./index";
import { FluxFillProvider } from "./flux-fill";

export function createImageProvider(): ImageProvider {
  if (process.env.IMAGE_PROVIDER !== "flux-fill") return new MockImageProvider();

  const token = process.env.HF_TOKEN ?? process.env.HUGGINGFACE_API_TOKEN;
  if (!token) {
    return new MockImageProvider();
  }

  return new FluxFillProvider(token);
}