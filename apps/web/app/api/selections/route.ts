import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUserId, isSameOrigin } from "../../../lib/auth";
import { prisma } from "../../../lib/prisma";

const selectionSchema = z.object({
  versionId: z.string().min(1),
  type: z.enum(["REGION", "BRUSH", "OBJECT"]),
  bbox: z.object({
    x: z.number().nonnegative(),
    y: z.number().nonnegative(),
    width: z.number().positive(),
    height: z.number().positive(),
  }),
  maskBase64: z.string().optional(),
});

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: "Request origin is not allowed." } },
      { status: 403 },
    );
  }
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Sign in to save a selection." } },
      { status: 401 },
    );
  }
  const parsed = selectionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Selection coordinates are invalid." } },
      { status: 400 },
    );
  }
  const version = await prisma.imageVersion.findFirst({
    where: { id: parsed.data.versionId, project: { userId } },
    select: { id: true, width: true, height: true },
  });
  if (!version) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "Image version not found." } },
      { status: 404 },
    );
  }
  const { bbox, maskBase64 } = parsed.data;
  if (bbox.x + bbox.width > version.width + 2 || bbox.y + bbox.height > version.height + 2) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Selection must stay inside the image." } },
      { status: 400 },
    );
  }

  const metadata = maskBase64 ? JSON.stringify({ maskBase64 }) : null;

  const selection = await prisma.selection.create({
    data: {
      versionId: version.id,
      type: parsed.data.type,
      bbox: JSON.stringify(bbox),
      metadata,
    },
    select: { id: true, type: true, bbox: true },
  });
  return NextResponse.json({ data: selection }, { status: 201 });
}