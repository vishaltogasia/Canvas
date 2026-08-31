import { MockImageProvider, type ImageProvider } from "./index";
import { InfinallProvider } from "./infinall";

export function createImageProvider(): ImageProvider {
  const providerName = process.env.IMAGE_PROVIDER?.toLowerCase();

  if (providerName === "mock") {
    return new MockImageProvider();
  }

  const infinallKey = process.env.INFINALL_API_KEY;

  if (infinallKey && infinallKey.trim().length > 0) {
    return new InfinallProvider(infinallKey.trim());
  }

  console.warn(
    "[AI Provider] INFINALL_API_KEY is not set or empty. Falling back to MockImageProvider.",
  );
  return new MockImageProvider();
}
