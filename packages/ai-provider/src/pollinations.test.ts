import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import {
  buildPollinationsUrl,
  composeEditPrompt,
  PollinationsProvider,
  sanitizePrompt,
} from "./pollinations";
import { ColabInpaintProvider } from "./colab-inpaint";

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const pngBuffer = async () =>
  sharp({ create: { width: 64, height: 64, channels: 4, background: "#ffffff" } })
    .png()
    .toBuffer();

const imageResponse = async () =>
  new Response(new Uint8Array(await pngBuffer()), {
    headers: { "Content-Type": "image/png" },
  });

// ---------------------------------------------------------------------------
// PollinationsProvider tests
// ---------------------------------------------------------------------------

describe("PollinationsProvider", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("builds the correct URL schema with sanitized prompt, model=flux, and nologo=true", () => {
    const url = buildPollinationsUrl("a beautiful cat in space", 1024, 1024, 42);
    expect(url).toBe(
      "https://image.pollinations.ai/prompt/a%20beautiful%20cat%20in%20space?width=1024&height=1024&model=flux&nologo=true&seed=42&enhance=true",
    );
  });

  it("generates an image via GET request to pollinations endpoint", async () => {
    let capturedUrl = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      capturedUrl = String(input);
      return imageResponse();
    });

    const provider = new PollinationsProvider();
    const result = await provider.generate({
      prompt: "a scenic mountain",
      aspectRatio: "16:9",
    });

    expect(capturedUrl).toContain("https://image.pollinations.ai/prompt/");
    expect(capturedUrl).toContain("model=flux");
    expect(capturedUrl).toContain("nologo=true");
    expect(capturedUrl).toContain("width=1600");
    expect(capturedUrl).toContain("height=900");
    expect(result.contentType).toBe("image/png");
    expect(result.model).toBe("pollinations-flux");
    expect(result.bytes.byteLength).toBeGreaterThan(0);
  });

  it("sanitizes and enhances text/typography prompts", () => {
    const sanitized = sanitizePrompt('a coffee mug with the word "COFFEE"');
    expect(sanitized.cleaned).toContain('"COFFEE"');
    expect(sanitized.cleaned).toContain("typography");
    expect(sanitized.hasExactText).toBe(true);
  });

  it.each([
    ["a red apple on a table", "a green apple", "a green apple on a table"],
    ["a blue car in a garage", "a yellow car", "a yellow car in a garage"],
    ["a wooden chair beside a window", "a red bicycle", "a red bicycle beside a window"],
  ])("composes '%s' + '%s' as '%s'", (original, edit, expected) => {
    expect(composeEditPrompt(original, edit)).toBe(expected);
  });
});

// ---------------------------------------------------------------------------
// ColabInpaintProvider tests
// ---------------------------------------------------------------------------

describe("ColabInpaintProvider", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("sends inpainting payload to remote Colab ngrok backend and returns result", async () => {
    const dummyOutputPng = await pngBuffer();
    const dummyOutputB64 = Buffer.from(dummyOutputPng).toString("base64");

    let sentEndpoint = "";
    let sentBody: any = null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      sentEndpoint = String(input);
      sentBody = JSON.parse(init?.body as string);
      return new Response(
        JSON.stringify({
          status: "success",
          image_base64: dummyOutputB64,
        }),
        { headers: { "Content-Type": "application/json" } },
      );
    });

    const provider = new ColabInpaintProvider({
      backendUrl: "https://abcdef.ngrok-free.app",
    });

    const sourceBytes = new Uint8Array(await pngBuffer());
    const result = await provider.edit({
      prompt: "add a golden crown",
      sourceBytes,
      width: 64,
      height: 64,
      bbox: { x: 10, y: 10, width: 20, height: 20 },
    });

    expect(sentEndpoint).toBe("https://abcdef.ngrok-free.app/inpaint");
    expect(sentBody.prompt).toBe("add a golden crown");
    expect(sentBody.image_base64).toBeTruthy();
    expect(sentBody.mask_base64).toBeTruthy();
    expect(sentBody.num_inference_steps).toBe(25);
    expect(sentBody.guidance_scale).toBe(7.5);
    expect(result.model).toBe("colab-sd-inpainting");
    expect(result.contentType).toBe("image/png");
    expect(result.bytes.byteLength).toBeGreaterThan(0);
  });

  it("throws descriptive error when backend is not reachable or returns error status", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("GPU out of memory", { status: 500 }),
    );

    const provider = new ColabInpaintProvider({
      backendUrl: "https://test.ngrok-free.app",
    });
    const sourceBytes = new Uint8Array(await pngBuffer());

    await expect(
      provider.edit({
        prompt: "test error",
        sourceBytes,
        width: 64,
        height: 64,
        bbox: { x: 0, y: 0, width: 32, height: 32 },
      }),
    ).rejects.toThrow(/HTTP 500/);
  });
});
