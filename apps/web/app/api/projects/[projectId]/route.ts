import { NextResponse } from "next/server";
import { getSessionUserId } from "../../../../lib/auth";
import { prisma } from "../../../../lib/prisma";

export async function GET(_request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in to view this project." } }, { status: 401 });
  const { projectId } = await params;
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: {
      id: true,
      name: true,
      versions: { orderBy: { createdAt: "desc" }, select: { id: true, parentVersionId: true, imageUrl: true, prompt: true, width: true, height: true, createdAt: true } },
    },
  });
  if (!project) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Project not found." } }, { status: 404 });
  return NextResponse.json({ data: { ...project, latestVersion: project.versions[0] ?? null } });
}