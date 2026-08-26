import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { composeEditPrompt, PollinationsProvider } from "./pollinations";

const imageResponse = async () => new Response(new Uint8Array(await sharp({ create: { width: 64, height: 64, channels: 4, background: "#ffffff" } }).png().toBuffer()), { headers: { "Content-Type": "image/png" } });

describe("Pollinations provider", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("regenerates edits with the original and new prompts", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      expect(String(input)).toContain(encodeURIComponent("a green apple on a table"));
      return imageResponse();
    });

    const result = await new PollinationsProvider().edit({
      originalPrompt: "a red apple on a table",
      prompt: "a green apple",
      sourceBytes: new Uint8Array([1]),
      width: 64,
      height: 64,
      bbox: { x: 0, y: 0, width: 64, height: 64 },
    });

    expect(result.model).toBe("pollinations-flux");
    expect(result.contentType).toBe("image/png");
    expect(result.bytes.byteLength).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([
    ["a red apple on a table", "a green apple", "a green apple on a table"],
    ["a blue car in a garage", "a yellow car", "a yellow car in a garage"],
    ["a wooden chair beside a window", "a red bicycle", "a red bicycle beside a window"],
  ])("composes %s + %s as %s", (original, edit, expected) => {
    expect(composeEditPrompt(original, edit)).toBe(expected);
    expect(composeEditPrompt(original, edit)).not.toMatch(/another|additional|refine|apply/i);
  });
});
