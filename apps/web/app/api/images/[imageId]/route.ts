import { NextResponse } from "next/server";
import { getSessionUserId } from "../../../../lib/auth";
import { loadImage } from "../../../../lib/image-storage";
import { prisma } from "../../../../lib/prisma";

export async function GET(_request: Request, { params }: { params: Promise<{ imageId: string }> }) {
  const userId = await getSessionUserId();
  if (!userId) return new NextResponse("Unauthorized", { status: 401 });
  const { imageId } = await params;
  const version = await prisma.imageVersion.findFirst({ where: { id: imageId, project: { userId } }, select: { id: true } });
  if (!version) return new NextResponse("Not found", { status: 404 });
  try {
    const bytes = await loadImage(imageId);
    return new NextResponse(bytes, { headers: { "Content-Type": detectImageContentType(bytes), "Cache-Control": "private, max-age=31536000, immutable" } });
  } catch { return new NextResponse("Not found", { status: 404 }); }
}

function detectImageContentType(bytes: Uint8Array): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  return "image/svg+xml";
}