import { MockImageProvider, type ImageProvider } from "./index";
import { FluxFillProvider } from "./flux-fill";
import { composeEditPrompt, PollinationsProvider } from "./pollinations";

export function createImageProvider(): ImageProvider {
  const token = process.env.HF_TOKEN ?? process.env.HUGGINGFACE_API_TOKEN;
  const providerName = process.env.IMAGE_PROVIDER?.toLowerCase();

  if (providerName === "mock") {
    return new MockImageProvider();
  }

  const flux = token ? new FluxFillProvider(token, false) : null;
  const pollinations = new PollinationsProvider();
  if (providerName === "flux-fill") return flux ?? new MockImageProvider();
  if (providerName === "pollinations") return new FallbackImageProvider(null, pollinations);
  // Default: FLUX first (generation + inpainting), Pollinations context-aware fallback, mock last
  return new FallbackImageProvider(flux, pollinations);
}

class FallbackImageProvider implements ImageProvider {
  private readonly mock = new MockImageProvider();

  constructor(
    private readonly flux: FluxFillProvider | null,
    private readonly pollinations: PollinationsProvider,
  ) {}

  // ---------------------------------------------------------------------------
  // Image generation: FLUX first → Pollinations → mock
  // ---------------------------------------------------------------------------

  async generate(request: Parameters<ImageProvider["generate"]>[0]): ReturnType<ImageProvider["generate"]> {
    if (this.flux) {
      try {
        console.info("[ProviderFactory] Serving generation with FLUX (first priority).");
        return await this.flux.generate(request);
      } catch (error) {
        console.warn("[ProviderFactory] FLUX generation failed; trying Pollinations.", error);
      }
    }
    try {
      console.info("[ProviderFactory] Serving generation with Pollinations (fallback).");
      return await this.pollinations.generate(request);
    } catch (error) {
      console.warn("[ProviderFactory] Pollinations generation failed; using mock.", error);
    }
    console.info("[ProviderFactory] Serving generation with mock (last resort).");
    return this.mock.generate(request);
  }

  // ---------------------------------------------------------------------------
  // Image editing (inpainting):
  //   1st  FLUX.1-Fill-dev – proper mask-based inpainting (best quality)
  //   2nd  Pollinations generate with a COMPOSED prompt that merges the original
  //        image's scene context with the edit instruction, so the output stays
  //        visually coherent with the source image even though it's a full
  //        regeneration. This is the "image context preserved" fallback.
  //   3rd  mock – SVG placeholder for local dev / CI
  //
  // NOTE: p-image-edit (Pollinations inpainting endpoint) is NOT used in the
  // fallback chain because it ignores the source image and mask and generates
  // a completely unrelated image. composeEditPrompt() gives far better results.
  // ---------------------------------------------------------------------------

  async edit(request: Parameters<ImageProvider["edit"]>[0]): ReturnType<ImageProvider["edit"]> {
    // --- 1st choice: FLUX Fill inpainting (true localized edit) ---
    if (this.flux) {
      try {
        console.info("[ProviderFactory] Serving edit with FLUX Fill inpainting (first priority).");
        return await this.flux.edit(request);
      } catch (error) {
        console.warn(
          "[ProviderFactory] FLUX Fill inpainting failed (ZeroGPU quota or error); " +
          "falling back to Pollinations context-aware generation.",
          error,
        );
      }
    }

    // --- 2nd choice: Pollinations text-to-image with scene-aware composed prompt ---
    // composeEditPrompt() intelligently merges:
    //   originalPrompt = the scene the user started with (e.g. "a house near a lake with a boat")
    //   editPrompt     = the change they want           (e.g. "a dolphin leaping from the water")
    // → composed result                                  "a dolphin leaping from the water near a lake"
    // This keeps the scene context (lake, mountains, trees…) intact in the generated output.
    try {
      const composedPrompt = composeEditPrompt(request.originalPrompt, request.prompt);
      console.info(
        `[ProviderFactory] Serving edit with Pollinations context-aware generation. ` +
        `Composed prompt: "${composedPrompt}"`,
      );
      return await this.pollinations.generate({
        prompt: composedPrompt,
        aspectRatio: request.width / request.height >= 1.5 ? "16:9" : "1:1",
      });
    } catch (error) {
      console.warn("[ProviderFactory] Pollinations context-aware generation also failed; using mock.", error);
    }

    // --- 3rd choice: mock (SVG placeholder) ---
    console.info("[ProviderFactory] All edit providers failed; using mock edit.");
    return this.mock.edit(request);
  }
}
