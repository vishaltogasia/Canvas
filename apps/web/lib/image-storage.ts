import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

const imageDirectory = path.join(process.cwd(), "storage", "images");

export async function saveImage(id: string, bytes: Uint8Array) {
  await mkdir(imageDirectory, { recursive: true });
  await writeFile(path.join(imageDirectory, `${id}.svg`), bytes);
}

export async function loadImage(id: string) {
  return readFile(path.join(imageDirectory, `${id}.svg`));
}

export async function deleteImage(id: string) {
  await unlink(path.join(imageDirectory, `${id}.svg`)).catch(() => undefined);
}