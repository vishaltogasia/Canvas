"use client";

import Link from "next/link";
import { PointerEvent, useEffect, useRef, useState } from "react";

export default function Workspace({ projectId }: { projectId: string }) {
  const [prompt, setPrompt] = useState("");
  const [status, setStatus] = useState<"idle" | "processing" | "succeeded" | "failed">("idle");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [versionId, setVersionId] = useState<string | null>(null);
  const [selectionId, setSelectionId] = useState<string | null>(null);
  const [editPrompt, setEditPrompt] = useState("");
  const [tool, setTool] = useState<"select" | "region">("select");
  const [selection, setSelection] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const selectionStart = useRef<{ x: number; y: number } | null>(null);
  const selectionValue = useRef<{ left: number; top: number; width: number; height: number } | null>(null);

  useEffect(() => {
    fetch(`/api/projects/${projectId}`).then(async (response) => {
      if (!response.ok) return;
      const result = await response.json() as { data?: { latestVersion?: { id: string; imageUrl: string; prompt: string | null } | null } };
      const version = result.data?.latestVersion;
      if (version) { setVersionId(version.id); setImageUrl(version.imageUrl); if (version.prompt) setPrompt(version.prompt); setStatus("succeeded"); }
    }).catch(() => undefined);
  }, [projectId]);

  async function generateImage() {
    if (prompt.trim().length < 3) return;
    setStatus("processing"); setError("");
    let response: Response;
    try { response = await fetch("/api/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId, prompt, aspectRatio: "16:9", clientRequestId: crypto.randomUUID() }) }); } catch { setStatus("failed"); setError("Could not connect to the generation service."); return; }
    const result = await response.json() as { data?: { jobId: string }; error?: { message: string } };
    if (!response.ok || !result.data) { setStatus("failed"); setError(result.error?.message ?? "Could not start generation."); return; }
    const poll = async () => {
      let jobResponse: Response;
      try { jobResponse = await fetch(`/api/jobs/${result.data!.jobId}`); } catch { setStatus("failed"); setError("Could not read generation status."); return; }
      const job = await jobResponse.json() as { data?: { status: string; versionId: string | null; errorMessage: string | null } };
      if (!job.data) { setStatus("failed"); setError("Could not read generation status."); return; }
      if (job.data.status === "SUCCEEDED" && job.data.versionId) { setVersionId(job.data.versionId); setImageUrl(`/api/images/${job.data.versionId}`); setStatus("succeeded"); return; }
      if (job.data.status === "FAILED") { setStatus("failed"); setError(job.data.errorMessage ?? "Generation failed."); return; }
      window.setTimeout(poll, 300);
    };
    window.setTimeout(poll, 300);
  }

  function startSelection(event: PointerEvent<HTMLDivElement>) {
    if (!imageRef.current || tool !== "region") return;
    const bounds = imageRef.current.getBoundingClientRect();
    selectionStart.current = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    event.currentTarget.setPointerCapture(event.pointerId);
    const nextSelection = { left: selectionStart.current.x, top: selectionStart.current.y, width: 0, height: 0 };
    selectionValue.current = nextSelection;
    setSelection(nextSelection);
  }

  function updateSelection(event: PointerEvent<HTMLDivElement>) {
    if (!selectionStart.current || !imageRef.current) return;
    const bounds = imageRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(bounds.width, event.clientX - bounds.left));
    const y = Math.max(0, Math.min(bounds.height, event.clientY - bounds.top));
    const start = selectionStart.current;
    const nextSelection = { left: Math.min(start.x, x), top: Math.min(start.y, y), width: Math.abs(x - start.x), height: Math.abs(y - start.y) };
    selectionValue.current = nextSelection;
    setSelection(nextSelection);
  }

  async function finishSelection() {
    const finalSelection = selectionValue.current;
    if (!finalSelection || !versionId || !imageRef.current || finalSelection.width < 4 || finalSelection.height < 4) return;
    const bounds = imageRef.current.getBoundingClientRect();
    const scaleX = imageRef.current.naturalWidth / bounds.width;
    const scaleY = imageRef.current.naturalHeight / bounds.height;
    const bbox = { x: Math.round(finalSelection.left * scaleX), y: Math.round(finalSelection.top * scaleY), width: Math.round(finalSelection.width * scaleX), height: Math.round(finalSelection.height * scaleY) };
    const response = await fetch("/api/selections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ versionId, type: "REGION", bbox }) });
    const result = await response.json() as { data?: { id: string } };
    if (!response.ok || !result.data) setError("Could not save this selection.");
    else setSelectionId(result.data.id);
    selectionStart.current = null;
  }

  async function editImage() {
    if (!versionId || !selectionId || editPrompt.trim().length < 3) return;
    setStatus("processing"); setError("");
    const response = await fetch("/api/edit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ versionId, selectionId, prompt: editPrompt, clientRequestId: crypto.randomUUID() }) });
    const result = await response.json() as { data?: { jobId: string }; error?: { message: string } };
    if (!response.ok || !result.data) { setStatus("failed"); setError(result.error?.message ?? "Could not start edit."); return; }
    const poll = async () => {
      const jobResponse = await fetch(`/api/jobs/${result.data!.jobId}`);
      const job = await jobResponse.json() as { data?: { status: string; versionId: string | null; errorMessage: string | null } };
      if (!job.data) { setStatus("failed"); setError("Could not read edit status."); return; }
      if (job.data.status === "SUCCEEDED" && job.data.versionId) { setVersionId(job.data.versionId); setImageUrl(`/api/images/${job.data.versionId}`); setStatus("succeeded"); setSelection(null); setSelectionId(null); return; }
      if (job.data.status === "FAILED") { setStatus("failed"); setError(job.data.errorMessage ?? "Edit failed."); return; }
      window.setTimeout(poll, 300);
    };
    window.setTimeout(poll, 300);
  }

  function handlePromptKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>, action: () => void) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      action();
    }
  }

  return (
    <main className="editor-shell">
      <header className="editor-topbar">
        <Link className="brand" href="/projects"><span className="brand-mark">C</span> Canvas</Link>
        <span className="project-breadcrumb">Project / {projectId.slice(0, 8)}</span>
        <span className="status">Editor ready</span>
      </header>
      <section className={`editor-layout ${imageUrl ? "has-image" : ""}`} aria-label="Image editor workspace">
        <aside className="tool-rail" aria-label="Editor tools">
          <button className={`tool ${tool === "select" ? "active" : ""}`} type="button" aria-label="Select tool" onClick={() => setTool("select")}>↖<small>Select</small></button>
          <button className={`tool ${tool === "region" ? "active" : ""}`} type="button" aria-label="Spotlight tool" onClick={() => setTool("region")}>◌<small>Spotlight</small></button>
          <button className="tool" type="button" aria-label="Brush tool">✦<small>Brush</small></button>
          <button className="tool" type="button" aria-label="Pan tool">✋<small>Pan</small></button>
        </aside>
        <div className="editor-main">
          <div className="canvas-stage">{imageUrl ? <div className="image-canvas" onPointerDown={startSelection} onPointerMove={updateSelection} onPointerUp={finishSelection}><img ref={imageRef} className="generated-image" src={imageUrl} alt={prompt} draggable={false} />{selection && <div className="selection-box" style={{ left: selection.left, top: selection.top, width: selection.width, height: selection.height }} />}</div> : <div className="canvas-placeholder"><span className="empty-mark">+</span><strong>{status === "processing" ? "Creating your image..." : "Your image will appear here"}</strong><span>{status === "processing" ? "You can keep working while the job runs." : "Generate an image or upload one to begin."}</span></div>}</div>
          <aside className={`prompt-panel ${imageUrl ? "bottom-prompt" : ""}`}>
          {!imageUrl ? <>
          <p className="eyebrow">Create</p>
          <h1>Describe an image</h1>
          <textarea placeholder="A cinematic photograph of..." aria-label="Image prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => handlePromptKeyDown(event, generateImage)} disabled={status === "processing"} />
          <button className="button full-width" type="button" onClick={generateImage} disabled={status === "processing" || prompt.trim().length < 3}>{status === "processing" ? "Generating..." : "Generate image"} <span aria-hidden="true">→</span></button>
          {error && <p className="form-error" role="alert">{error}</p>}
          <p className="panel-note">Start with a clear description. You can refine a selected region next.</p>
          <div className="panel-divider" />
          <p className="eyebrow">History</p>
          <p className="muted-copy">Your immutable versions will appear here.</p>
          </> : <>
          <p className="eyebrow">{selectionId ? "Selected region" : "Image ready"}</p>
          <div className="bottom-prompt-row"><textarea placeholder={selectionId ? "Describe what should change..." : "Select a region to start an edit..."} aria-label="Edit prompt" value={editPrompt} onChange={(event) => setEditPrompt(event.target.value)} onKeyDown={(event) => handlePromptKeyDown(event, editImage)} disabled={status === "processing" || !selectionId} /><button className="button" type="button" onClick={editImage} disabled={status === "processing" || !selectionId || editPrompt.trim().length < 3}>{status === "processing" ? "Applying..." : "Apply edit"}<span aria-hidden="true">→</span></button></div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <p className="panel-note">{selectionId ? "Only the selected region will be changed." : "Choose Spotlight, then drag across the part you want to change."}</p>
          </>}
        </aside>
        </div>
      </section>
    </main>
  );
}