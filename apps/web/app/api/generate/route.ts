import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUserId, isSameOrigin } from "../../../lib/auth";
import { processGenerationJob } from "../../../lib/generation";
import { prisma } from "../../../lib/prisma";

const generateSchema = z.object({
  projectId: z.string().min(1),
  prompt: z.string().trim().min(3).max(2000),
  aspectRatio: z.enum(["1:1", "16:9", "4:3"]).default("1:1"),
  clientRequestId: z.string().uuid(),
});

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: { code: "FORBIDDEN", message: "Request origin is not allowed." } }, { status: 403 });
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in to generate images." } }, { status: 401 });
  const parsed = generateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { code: "VALIDATION_ERROR", message: "Enter a prompt and choose a valid project." } }, { status: 400 });
  const project = await prisma.project.findFirst({ where: { id: parsed.data.projectId, userId }, select: { id: true } });
  if (!project) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Project not found." } }, { status: 404 });
  const existing = await prisma.editJob.findFirst({ where: { clientRequestId: parsed.data.clientRequestId, project: { userId } }, select: { id: true } });
  if (existing) return NextResponse.json({ data: { jobId: existing.id } });
  const job = await prisma.editJob.create({ data: { projectId: project.id, prompt: parsed.data.prompt, aspectRatio: parsed.data.aspectRatio, provider: "mock", clientRequestId: parsed.data.clientRequestId } });
  void processGenerationJob(job.id);
  return NextResponse.json({ data: { jobId: job.id } }, { status: 202 });
}