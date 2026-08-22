import Workspace from "./workspace";
import { notFound, redirect } from "next/navigation";
import { getSessionUserId } from "../../../lib/auth";
import { prisma } from "../../../lib/prisma";

export default async function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const userId = await getSessionUserId();
  if (!userId) redirect(`/login?next=/projects/${projectId}`);
  const project = await prisma.project.findFirst({ where: { id: projectId, userId }, select: { id: true } });
  if (!project) notFound();
  return <Workspace projectId={projectId} />;
}