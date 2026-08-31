import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUserId, isSameOrigin } from "../../../lib/auth";
import { prisma } from "../../../lib/prisma";

const projectSchema = z.object({ name: z.string().trim().min(1).max(80) });

export async function GET() {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in to view projects." } }, { status: 401 });
  const projects = await prisma.project.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      name: true,
      createdAt: true,
      versions: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { id: true, imageUrl: true },
      },
    },
  });
  const projectsWithPreview = projects.map((p) => ({
    id: p.id,
    name: p.name,
    createdAt: p.createdAt,
    latestImageVersionId: p.versions[0]?.id ?? null,
  }));
  return NextResponse.json({ data: projectsWithPreview });
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: { code: "FORBIDDEN", message: "Request origin is not allowed." } }, { status: 403 });
  const parsed = projectSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: "Enter a project name." } }, { status: 400 });
  }

  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in to create projects." } }, { status: 401 });
  const project = await prisma.project.create({
    data: { name: parsed.data.name, userId },
    select: { id: true, name: true, createdAt: true },
  });
  return NextResponse.json({ data: project }, { status: 201 });
}