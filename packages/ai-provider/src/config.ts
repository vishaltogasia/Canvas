import { MockImageProvider, type ImageProvider } from "./index";
import { FluxFillProvider } from "./flux-fill";

export function createImageProvider(): ImageProvider {
  const token = process.env.HF_TOKEN ?? process.env.HUGGINGFACE_API_TOKEN;
  const providerName = process.env.IMAGE_PROVIDER?.toLowerCase();

  if (providerName === "mock") {
    return new MockImageProvider();
  }

  if (providerName === "flux-fill" || !!token) {
    if (!token) {
      return new MockImageProvider();
    }

    return new FluxFillProvider(token);
  }

  return new MockImageProvider();
}