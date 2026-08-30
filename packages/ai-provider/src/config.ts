import { MockImageProvider, type ImageProvider } from "./index";
import { FluxFillProvider } from "./flux-fill";
import { ColabInpaintProvider } from "./colab-inpaint";
import { composeEditPrompt, PollinationsProvider } from "./pollinations";

export function createImageProvider(): ImageProvider {
  const providerName = process.env.IMAGE_PROVIDER?.toLowerCase();

  if (providerName === "mock") {
    return new MockImageProvider();
  }

  const token = process.env.HF_TOKEN ?? process.env.HUGGINGFACE_API_TOKEN;
  const colabUrl = process.env.COLAB_BACKEND_URL;

  const flux = token ? new FluxFillProvider(token, false) : null;
  const pollinations = new PollinationsProvider();
  const colab = colabUrl ? new ColabInpaintProvider({ backendUrl: colabUrl }) : null;

  if (providerName === "flux-fill") {
    return flux ?? new MockImageProvider();
  }

  if (providerName === "colab") {
    return colab ? new TwoTierHybridProvider(pollinations, colab, flux) : new MockImageProvider();
  }

  // Default: Two-Tier Hybrid Architecture
  // Tier 1: Base Image Generation via FLUX / Pollinations
  // Tier 2: Inpainting via Google Colab T4 GPU (SD Inpainting on ngrok)
  return new TwoTierHybridProvider(pollinations, colab, flux);
}

export class TwoTierHybridProvider implements ImageProvider {
  private readonly mock = new MockImageProvider();

  constructor(
    private readonly pollinations: PollinationsProvider,
    private readonly colab: ColabInpaintProvider | null,
    private readonly flux: FluxFillProvider | null = null,
  ) {}

  // ---------------------------------------------------------------------------
  // Tier 1: Text-to-Image Base Generation (FLUX / Pollinations.ai)
  // ---------------------------------------------------------------------------
  async generate(request: Parameters<ImageProvider["generate"]>[0]): ReturnType<ImageProvider["generate"]> {
    // 1st Priority (if HF_TOKEN is configured): Direct Black Forest Labs FLUX.1-dev
    if (this.flux) {
      try {
        console.info("[HybridProvider] Tier 1: Serving generation with direct FLUX.1 (high text accuracy).");
        return await this.flux.generate(request);
      } catch (error) {
        console.warn("[HybridProvider] Direct FLUX generation failed; falling back to Pollinations.", error);
      }
    }

    // 2nd Priority: Pollinations.ai FLUX
    try {
      console.info("[HybridProvider] Tier 1: Serving generation with Pollinations.");
      return await this.pollinations.generate(request);
    } catch (error) {
      console.warn("[HybridProvider] Pollinations generation failed; falling back to mock.", error);
    }

    console.info("[HybridProvider] Serving generation with mock.");
    return this.mock.generate(request);
  }

  // ---------------------------------------------------------------------------
  // Tier 2: Inpainting / Selected-Area Editing (Google Colab SD Inpainting Backend)
  // ---------------------------------------------------------------------------
  async edit(request: Parameters<ImageProvider["edit"]>[0]): ReturnType<ImageProvider["edit"]> {
    // 1st Priority: Colab Inpainting Backend (SD Inpainting on GPU)
    if (this.colab && this.colab.isConfigured()) {
      try {
        console.info(`[HybridProvider] Tier 2: Serving inpainting with Colab backend (${this.colab.getBackendUrl()}).`);
        return await this.colab.edit(request);
      } catch (error) {
        console.warn("[HybridProvider] Colab inpainting failed; falling back to alternative provider.", error);
      }
    }

    // 2nd Priority (if HF Token is present): FLUX Fill
    if (this.flux) {
      try {
        console.info("[HybridProvider] Serving edit with FLUX Fill inpainting fallback.");
        return await this.flux.edit(request);
      } catch (error) {
        console.warn("[HybridProvider] FLUX Fill fallback failed.", error);
      }
    }

    // 3rd Priority: Pollinations context-aware generation fallback
    try {
      const composedPrompt = composeEditPrompt(request.originalPrompt, request.prompt);
      console.info(`[HybridProvider] Serving edit with Pollinations context-aware fallback: "${composedPrompt}"`);
      return await this.pollinations.generate({
        prompt: composedPrompt,
        aspectRatio: request.width / request.height >= 1.5 ? "16:9" : "1:1",
      });
    } catch (error) {
      console.warn("[HybridProvider] Pollinations fallback failed; using mock.", error);
    }

    // Last Resort: Mock SVG
    console.info("[HybridProvider] All edit providers failed; using mock edit.");
    return this.mock.edit(request);
  }
}
