export interface Point { x: number; y: number; }
export interface Size { width: number; height: number; }
export interface Viewport { offsetX: number; offsetY: number; scale: number; }

export function imageToCanvas(point: Point, viewport: Viewport): Point {
  return { x: point.x * viewport.scale + viewport.offsetX, y: point.y * viewport.scale + viewport.offsetY };
}

export function canvasToImage(point: Point, viewport: Viewport): Point {
  return { x: (point.x - viewport.offsetX) / viewport.scale, y: (point.y - viewport.offsetY) / viewport.scale };
}

export function screenToCanvas(point: Point, canvasBounds: { left: number; top: number }): Point {
  return { x: point.x - canvasBounds.left, y: point.y - canvasBounds.top };
}

export function canvasToScreen(point: Point, canvasBounds: { left: number; top: number }): Point {
  return { x: point.x + canvasBounds.left, y: point.y + canvasBounds.top };
}

export function fitImage(image: Size, canvas: Size): Viewport {
  const scale = Math.min(canvas.width / image.width, canvas.height / image.height);
  return { scale, offsetX: (canvas.width - image.width * scale) / 2, offsetY: (canvas.height - image.height * scale) / 2 };
}