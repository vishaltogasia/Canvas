import { NextResponse } from "next/server";
import { getSessionUserId } from "../../../../lib/auth";
import { prisma } from "../../../../lib/prisma";

export async function GET(_request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Sign in to view this job." } }, { status: 401 });
  const { jobId } = await params;
  const job = await prisma.editJob.findFirst({ where: { id: jobId, project: { userId } }, select: { id: true, status: true, errorCode: true, errorMessage: true, versionId: true } });
  if (!job) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Job not found." } }, { status: 404 });
  return NextResponse.json({ data: job });
}