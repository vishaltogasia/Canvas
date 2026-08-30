import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { composeEditPrompt, PollinationsProvider } from "./pollinations";

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const pngBuffer = async () =>
  sharp({ create: { width: 64, height: 64, channels: 4, background: "#ffffff" } })
    .png()
    .toBuffer();

const jsonEditResponse = (url: string) =>
  new Response(JSON.stringify({ data: [{ url }] }), {
    headers: { "Content-Type": "application/json" },
  });

const imageResponse = async () =>
  new Response(new Uint8Array(await pngBuffer()), {
    headers: { "Content-Type": "image/png" },
  });

// ---------------------------------------------------------------------------
// PollinationsProvider tests
// ---------------------------------------------------------------------------

describe("Pollinations provider", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("calls the inpainting edit endpoint with image and mask", async () => {
    // First fetch → POST to /v1/images/edits, returns JSON with a URL
    // Second fetch → GET the image URL
    let callCount = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      callCount += 1;
      if (callCount === 1) {
        // Should be the inpainting POST
        expect(String(input)).toContain("/v1/images/edits");
        return jsonEditResponse("https://example.com/edited.png");
      }
      // Second call: fetching the image URL returned in the JSON
      return imageResponse();
    });

    const sourcePng = new Uint8Array(await pngBuffer());

    const result = await new PollinationsProvider().edit({
      originalPrompt: "a red apple on a table",
      prompt: "a green apple",
      sourceBytes: sourcePng,
      width: 64,
      height: 64,
      bbox: { x: 0, y: 0, width: 32, height: 32 },
    });

    expect(result.model).toBe("p-image-edit");
    expect(result.contentType).toBe("image/png");
    expect(result.bytes.byteLength).toBeGreaterThan(0);
    expect(callCount).toBe(2);
  });

  it("accepts a direct image/png response from the edit endpoint", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => imageResponse());

    const sourcePng = new Uint8Array(await pngBuffer());

    const result = await new PollinationsProvider().edit({
      originalPrompt: "a lake at sunset",
      prompt: "replace the boat with a dolphin",
      sourceBytes: sourcePng,
      width: 64,
      height: 64,
      bbox: { x: 10, y: 10, width: 20, height: 20 },
    });

    expect(result.model).toBe("p-image-edit");
    expect(result.bytes.byteLength).toBeGreaterThan(0);
  });

  it("throws when the edit API returns a non-OK status", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("Service Unavailable", { status: 503 }),
    );

    const sourcePng = new Uint8Array(await pngBuffer());

    await expect(
      new PollinationsProvider().edit({
        prompt: "any edit",
        sourceBytes: sourcePng,
        width: 64,
        height: 64,
        bbox: { x: 0, y: 0, width: 32, height: 32 },
      }),
    ).rejects.toThrow(/503/);
  });

  // composeEditPrompt is kept as a utility — verify it still works
  it.each([
    ["a red apple on a table", "a green apple", "a green apple on a table"],
    ["a blue car in a garage", "a yellow car", "a yellow car in a garage"],
    ["a wooden chair beside a window", "a red bicycle", "a red bicycle beside a window"],
  ])("composes '%s' + '%s' as '%s'", (original, edit, expected) => {
    expect(composeEditPrompt(original, edit)).toBe(expected);
    expect(composeEditPrompt(original, edit)).not.toMatch(/another|additional|refine|apply/i);
  });
});
