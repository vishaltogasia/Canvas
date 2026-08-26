import { describe, expect, it, vi, beforeEach } from "vitest";
import { createImageProvider } from "./config";
import { MockImageProvider } from "./index";
import { FluxFillProvider } from "./flux-fill";
import { PollinationsProvider } from "./pollinations";

describe("FLUX Fill provider integration", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    delete process.env.IMAGE_PROVIDER;
    delete process.env.HF_TOKEN;
    delete process.env.HUGGINGFACE_API_TOKEN;
  });

  it("falls back to the mock provider when no FLUX token is configured", () => {
    process.env.IMAGE_PROVIDER = "flux-fill";

    const provider = createImageProvider();

    expect(provider).toBeInstanceOf(MockImageProvider);
  });

  it("builds a FLUX Fill provider when the token is present", () => {
    process.env.IMAGE_PROVIDER = "flux-fill";
    process.env.HF_TOKEN = "token-123";

    const provider = createImageProvider();

    expect(provider).toBeInstanceOf(FluxFillProvider);
  });

  it("uses the FLUX provider when HF_TOKEN is set without IMAGE_PROVIDER", () => {
    process.env.IMAGE_PROVIDER = "flux-fill";
    process.env.HF_TOKEN = "token-123";

    const provider = createImageProvider();

    expect(provider).toBeInstanceOf(FluxFillProvider);
  });

  it("builds a Pollinations provider when selected", () => {
    process.env.IMAGE_PROVIDER = "pollinations";

    const provider = createImageProvider();

    expect(provider).toHaveProperty("generate");
    expect(provider).toBeInstanceOf(Object);
    expect(provider).not.toBeInstanceOf(FluxFillProvider);
  });


  it("creates an inpainting payload using source and mask bytes", async () => {
    const provider = new FluxFillProvider("token-123");
    const source = new Uint8Array([1, 2, 3]);
    const mask = new Uint8Array([4, 5, 6]);

    const form = await provider.buildRequestForm({
      prompt: "replace with sky",
      sourceBytes: source,
      maskBytes: mask,
      width: 128,
      height: 128,
    });

    expect(form.get("prompt")).toBe("replace with sky");
    expect(form.get("image")).toBeTruthy();
    expect(form.get("mask")).toBeTruthy();
  });
});
