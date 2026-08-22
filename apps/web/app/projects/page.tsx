import { redirect } from "next/navigation";
import { getSessionUserId } from "../../lib/auth";
import ProjectsClient from "./projects-client";

export default async function ProjectsPage() {
  if (!(await getSessionUserId())) redirect("/login?next=/projects");
  return <ProjectsClient />;
}