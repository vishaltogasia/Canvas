"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";

type Project = { id: string; name: string; createdAt: string };

export default function ProjectsClient() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [name, setName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();

  useEffect(() => {
    fetch("/api/projects").then(async (response) => {
      if (response.status === 401) { router.replace("/login?next=/projects"); return; }
      if (!response.ok) throw new Error("Could not load projects.");
      const result = await response.json() as { data: Project[] };
      setProjects(result.data);
    }).catch(() => setError("Could not load projects. Check the local database."));
  }, [router]);

  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    const response = await fetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
    const result = await response.json() as { data?: Project; error?: { message: string } };
    if (response.status === 401) { router.replace("/login?next=/projects"); return; }
    if (!response.ok || !result.data) { setError(result.error?.message ?? "Could not create project."); return; }
    setProjects((current) => [result.data!, ...current]); setName(""); setIsCreating(false);
  }

  return (
    <main className="app-shell">
      <header className="app-topbar"><Link className="brand" href="/"><span className="brand-mark">C</span> Canvas</Link><span className="status">Local workspace</span></header>
      <section className="library" aria-labelledby="projects-title">
        <div className="section-heading"><div><p className="eyebrow">Your workspace</p><h1 id="projects-title">Projects</h1></div><button className="button" type="button" onClick={() => setIsCreating(true)}>New project <span aria-hidden="true">+</span></button></div>
        {isCreating && <form className="create-form" onSubmit={createProject}><label htmlFor="project-name">Project name</label><div className="form-row"><input id="project-name" autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. City portrait" /><button className="button" type="submit">Create</button><button className="text-button" type="button" onClick={() => setIsCreating(false)}>Cancel</button></div></form>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {projects.length === 0 ? <div className="empty-state"><span className="empty-mark">+</span><h2>Start with a blank canvas</h2><p>Create a project to begin generating and refining images.</p></div> : <div className="project-grid">{projects.map((project) => <Link className="project-card" href={`/projects/${project.id}`} key={project.id}><div className="project-preview"><span>New canvas</span></div><div className="project-card-copy"><strong>{project.name}</strong><span>Created {new Date(project.createdAt).toLocaleDateString()}</span></div></Link>)}</div>}
      </section>
      <footer>Projects are stored securely in local SQLite. Image generation comes next.</footer>
    </main>
  );
}