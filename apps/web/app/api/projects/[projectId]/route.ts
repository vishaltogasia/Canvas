import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { getSessionUserId, isSameOrigin } from "../../../../lib/auth";
import { deleteImage } from "../../../../lib/image-storage";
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

export async function DELETE(_request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in to delete projects." } }, { status: 401 });
  const { projectId } = await params;
  if (!isSameOrigin(_request)) return NextResponse.json({ error: { code: "FORBIDDEN", message: "Request origin is not allowed." } }, { status: 403 });
  const project = await prisma.project.findFirst({ where: { id: projectId, userId }, select: { id: true, versions: { orderBy: { createdAt: "desc" }, select: { id: true, parentVersionId: true } } } });
  if (!project) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Project not found." } }, { status: 404 });
  await prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
    await transaction.editJob.deleteMany({ where: { projectId } });
    await transaction.selection.deleteMany({ where: { version: { projectId } } });
    await transaction.usageEvent.deleteMany({ where: { projectId } });
    for (const version of project.versions) await transaction.imageVersion.delete({ where: { id: version.id } });
    await transaction.project.delete({ where: { id: projectId } });
  });
  await Promise.all(project.versions.map((version) => deleteImage(version.id)));
  return NextResponse.json({ data: { deleted: true } });
}