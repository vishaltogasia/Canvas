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
  try { return new NextResponse(await loadImage(imageId), { headers: { "Content-Type": "image/svg+xml", "Cache-Control": "private, max-age=31536000, immutable" } }); } catch { return new NextResponse("Not found", { status: 404 }); }
}