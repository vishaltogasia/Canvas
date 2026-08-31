import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { InfinallProvider } from "./infinall";

const pngBuffer = async (color = "#336699") =>
  sharp({ create: { width: 64, height: 64, channels: 4, background: color } })
    .png()
    .toBuffer();

describe("InfinallProvider", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("successfully generates an image from gpt-image-2 base64 payload", async () => {
    const dummyPng = await pngBuffer();
    const dummyB64 = Buffer.from(dummyPng).toString("base64");

    const provider = new InfinallProvider("sk-test-key");
    vi.spyOn((provider as any).client.images, "generate").mockResolvedValue({
      data: [{ b64_json: dummyB64 }],
    });

    const result = await provider.generate({
      prompt: "a majestic mountain landscape",
      aspectRatio: "16:9",
    });

    expect(result.model).toBe("gpt-image-2");
    expect(result.contentType).toBe("image/png");
    expect(result.bytes.byteLength).toBeGreaterThan(0);
    expect(result.width).toBe(64);
    expect(result.height).toBe(64);
  });

  it("calls native client.images.edit() with image, mask, and prompt and composites safely", async () => {
    // Source image: solid blue
    const sourcePng = await pngBuffer("#0000ff");
    // Edited result from endpoint: solid red
    const editPng = await pngBuffer("#ff0000");
    const editB64 = Buffer.from(editPng).toString("base64");

    const provider = new InfinallProvider("sk-test-key");
    let capturedParams: any = null;
    vi.spyOn((provider as any).client.images, "edit").mockImplementation(async (params) => {
      capturedParams = params;
      return {
        data: [{ b64_json: editB64 }],
      };
    });

    // Create a half-image mask (left half white = edit, right half black = keep)
    const maskRaw = Buffer.alloc(64 * 64);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        maskRaw[y * 64 + x] = x < 32 ? 255 : 0;
      }
    }
    const maskPng = await sharp(maskRaw, { raw: { width: 64, height: 64, channels: 1 } })
      .png()
      .toBuffer();

    const result = await provider.edit({
      prompt: "turn left half red",
      originalPrompt: "a solid blue canvas",
      sourceBytes: new Uint8Array(sourcePng),
      maskBytes: new Uint8Array(maskPng),
      width: 64,
      height: 64,
      bbox: { x: 0, y: 0, width: 32, height: 64 },
    });

    // Verify client.images.edit was called with correct parameters
    expect(capturedParams).toBeTruthy();
    expect(capturedParams.model).toBe("gpt-image-2");
    expect(capturedParams.prompt).toBe("turn left half red");
    expect(capturedParams.image).toBeTruthy();
    expect(capturedParams.mask).toBeTruthy();

    expect(result.model).toBe("gpt-image-2");
    expect(result.contentType).toBe("image/png");
    expect(result.width).toBe(64);
    expect(result.height).toBe(64);

    // Verify pixel composite: right side (unselected) retains blue, left side (selected) receives red
    const resultRaw = await sharp(Buffer.from(result.bytes)).raw().toBuffer();
    // Pixel (x=50, y=32) is on the right unselected side -> should be predominantly blue
    const unselectedIndex = (32 * 64 + 50) * 4;
    expect(resultRaw[unselectedIndex]).toBeLessThan(50); // Red channel should be low
    expect(resultRaw[unselectedIndex + 2]).toBeGreaterThan(200); // Blue channel should be high

    // Pixel (x=10, y=32) is on the left selected side -> should be predominantly red
    const selectedIndex = (32 * 64 + 10) * 4;
    expect(resultRaw[selectedIndex]).toBeGreaterThan(200); // Red channel should be high
    expect(resultRaw[selectedIndex + 2]).toBeLessThan(50); // Blue channel should be low
  });
});
