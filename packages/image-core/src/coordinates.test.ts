import { describe, expect, it } from "vitest";
import { canvasToImage, fitImage, imageToCanvas, screenToCanvas } from "./coordinates";

describe("coordinate transforms", () => {
  it("round trips image coordinates through zoom and pan", () => {
    const viewport = { scale: 0.5, offsetX: 80, offsetY: 40 };
    const point = { x: 1200, y: 600 };
    expect(canvasToImage(imageToCanvas(point, viewport), viewport)).toEqual(point);
  });

  it("fits non-square images without distortion", () => {
    expect(fitImage({ width: 1600, height: 900 }, { width: 800, height: 800 })).toEqual({ scale: 0.5, offsetX: 0, offsetY: 175 });
  });

  it("converts screen points relative to the canvas", () => {
    expect(screenToCanvas({ x: 450, y: 260 }, { left: 100, top: 40 })).toEqual({ x: 350, y: 220 });
  });
});