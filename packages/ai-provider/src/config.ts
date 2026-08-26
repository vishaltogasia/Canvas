import { MockImageProvider, type ImageProvider } from "./index";
import { FluxFillProvider } from "./flux-fill";
import { PollinationsProvider } from "./pollinations";

export function createImageProvider(): ImageProvider {
  const token = process.env.HF_TOKEN ?? process.env.HUGGINGFACE_API_TOKEN;
  const providerName = process.env.IMAGE_PROVIDER?.toLowerCase();

  if (providerName === "mock") {
    return new MockImageProvider();
  }

  const flux = token ? new FluxFillProvider(token, false) : null;
  const pollinations = new PollinationsProvider();
  if (providerName === "flux-fill") return flux ?? new MockImageProvider();
  if (providerName === "pollinations") return new FallbackImageProvider(null, pollinations, flux);
  return new FallbackImageProvider(flux, pollinations);
}

class FallbackImageProvider implements ImageProvider {
  private readonly mock = new MockImageProvider();

  constructor(private readonly flux: FluxFillProvider | null, private readonly pollinations: PollinationsProvider, private readonly fallbackFlux: FluxFillProvider | null = null) {}

  async generate(request: Parameters<ImageProvider["generate"]>[0]): ReturnType<ImageProvider["generate"]> {
    try { return await this.pollinations.generate(request); } catch (error) { console.warn("[ProviderFactory] Pollinations generation failed; trying FLUX.", error); }
    if (this.flux) try { console.info("[ProviderFactory] Serving generation with FLUX."); return await this.flux.generate(request); } catch (error) { console.warn("[ProviderFactory] FLUX generation failed; using mock.", error); }
    console.info("[ProviderFactory] Serving generation with mock."); return this.mock.generate(request);
  }

  async edit(request: Parameters<ImageProvider["edit"]>[0]): ReturnType<ImageProvider["edit"]> {
    try { console.info("[ProviderFactory] Serving edit with Pollinations combined-prompt regeneration."); return await this.pollinations.edit(request); } catch (error) { console.warn("[ProviderFactory] Pollinations edit failed; trying FLUX.", error); }
    const editFallback = this.flux ?? this.fallbackFlux;
    if (editFallback) try { console.info("[ProviderFactory] Serving edit with FLUX."); return await editFallback.edit(request); } catch (error) { console.warn("[ProviderFactory] FLUX edit failed; using mock.", error); }
    console.info("[ProviderFactory] Serving edit with mock."); return this.mock.edit(request);
  }
}
