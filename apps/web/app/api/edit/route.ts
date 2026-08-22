import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUserId, isSameOrigin } from "../../../lib/auth";
import { processGenerationJob } from "../../../lib/generation";
import { prisma } from "../../../lib/prisma";

const editSchema = z.object({ versionId: z.string().min(1), selectionId: z.string().min(1), prompt: z.string().trim().min(3).max(2000), clientRequestId: z.string().uuid() });

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: { code: "FORBIDDEN", message: "Request origin is not allowed." } }, { status: 403 });
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in to edit images." } }, { status: 401 });
  const parsed = editSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: "Choose a region and describe the edit." } }, { status: 400 });
  const selection = await prisma.selection.findFirst({ where: { id: parsed.data.selectionId, versionId: parsed.data.versionId, version: { project: { userId } } }, select: { id: true } });
  if (!selection) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Selection not found." } }, { status: 404 });
  const source = await prisma.imageVersion.findFirst({ where: { id: parsed.data.versionId, project: { userId } }, select: { projectId: true } });
  if (!source) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Image version not found." } }, { status: 404 });
  const existing = await prisma.editJob.findFirst({ where: { clientRequestId: parsed.data.clientRequestId, project: { userId } }, select: { id: true } });
  if (existing) return NextResponse.json({ data: { jobId: existing.id } });
  const job = await prisma.editJob.create({ data: { projectId: source.projectId, sourceVersionId: parsed.data.versionId, selectionId: selection.id, prompt: parsed.data.prompt, provider: "mock", clientRequestId: parsed.data.clientRequestId } });
  void processGenerationJob(job.id);
  return NextResponse.json({ data: { jobId: job.id } }, { status: 202 });
}