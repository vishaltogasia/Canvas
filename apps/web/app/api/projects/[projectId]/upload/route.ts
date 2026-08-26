import { NextResponse } from "next/server";
import sharp from "sharp";
import { getSessionUserId, isSameOrigin } from "../../../../../lib/auth";
import { deleteImage, saveImage } from "../../../../../lib/image-storage";
import { prisma } from "../../../../../lib/prisma";

export async function POST(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: { code: "FORBIDDEN", message: "Request origin is not allowed." } }, { status: 403 });
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in to upload images." } }, { status: 401 });
  const { projectId } = await params;
  const project = await prisma.project.findFirst({ where: { id: projectId, userId }, select: { id: true } });
  if (!project) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Project not found." } }, { status: 404 });
  const form = await request.formData();
  const file = form.get("image");
  if (!(file instanceof File) || !file.type.startsWith("image/") || file.size > 20 * 1024 * 1024) return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: "Choose an image smaller than 20 MB." } }, { status: 400 });
  let image: Buffer;
  let metadata: sharp.Metadata;
  try {
    image = await sharp(Buffer.from(await file.arrayBuffer())).png().toBuffer();
    metadata = await sharp(image).metadata();
  } catch {
    return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: "That file is not a valid image." } }, { status: 400 });
  }
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 10000 || height > 10000) return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: "Image dimensions are not supported." } }, { status: 400 });
  const versionId = crypto.randomUUID();
  await saveImage(versionId, new Uint8Array(image));
  try {
    await prisma.imageVersion.create({ data: { id: versionId, projectId, rootVersionId: versionId, imageUrl: `/api/images/${versionId}`, thumbnailUrl: `/api/images/${versionId}`, previewUrl: `/api/images/${versionId}`, width, height, prompt: null, provider: "upload", providerModel: null } });
  } catch (error) {
    await deleteImage(versionId);
    throw error;
  }
  return NextResponse.json({ data: { id: versionId, imageUrl: `/api/images/${versionId}`, width, height } }, { status: 201 });
}