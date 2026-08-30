"use client";

import Link from "next/link";
import { PointerEvent, useEffect, useRef, useState } from "react";

type ProjectVersion = { id: string; imageUrl: string; prompt: string | null; createdAt: string; width: number; height: number };

export default function Workspace({ projectId }: { projectId: string }) {
  const [prompt, setPrompt] = useState("");
  const [status, setStatus] = useState<"idle" | "processing" | "succeeded" | "failed">("idle");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [versionId, setVersionId] = useState<string | null>(null);
  const [selectionId, setSelectionId] = useState<string | null>(null);
  const [editPrompt, setEditPrompt] = useState("");
  const [history, setHistory] = useState<ProjectVersion[]>([]);
  const [selectionToolEnabled, setSelectionToolEnabled] = useState(true);
  const [selection, setSelection] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const selectionStart = useRef<{ x: number; y: number } | null>(null);
  const selectionValue = useRef<{ left: number; top: number; width: number; height: number } | null>(null);

  useEffect(() => {
    fetch(`/api/projects/${projectId}`).then(async (response) => {
      if (!response.ok) return;
      const result = await response.json() as { data?: { versions: ProjectVersion[]; latestVersion?: ProjectVersion | null } };
      const version = result.data?.latestVersion;
      setHistory(result.data?.versions ?? []);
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
      if (job.data.status === "SUCCEEDED" && job.data.versionId) { setVersionId(job.data.versionId); setImageUrl(`/api/images/${job.data.versionId}`); setStatus("succeeded"); refreshHistory(); return; }
      if (job.data.status === "FAILED") { setStatus("failed"); setError(job.data.errorMessage ?? "Generation failed."); return; }
      window.setTimeout(poll, 300);
    };
    window.setTimeout(poll, 300);
  }

  async function refreshHistory() {
    const response = await fetch(`/api/projects/${projectId}`);
    if (!response.ok) return;
    const result = await response.json() as { data?: { versions: ProjectVersion[] } };
    setHistory(result.data?.versions ?? []);
  }

  function chooseVersion(version: ProjectVersion) {
    setVersionId(version.id); setImageUrl(version.imageUrl); setPrompt(version.prompt ?? ""); setSelection(null); setSelectionId(null); setError(""); setStatus("succeeded");
  }

  async function uploadImage(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setStatus("processing"); setError("");
    const dimensions = await getImageDimensions(file);
    if (!dimensions) { setStatus("failed"); setError("Could not read that image file."); return; }
    const form = new FormData(); form.append("image", file); form.append("width", String(dimensions.width)); form.append("height", String(dimensions.height));
    try {
      const response = await fetch(`/api/projects/${projectId}/upload`, { method: "POST", body: form });
      const result = await response.json() as { data?: { id: string; imageUrl: string }; error?: { message: string } };
      if (!response.ok || !result.data) { setStatus("failed"); setError(result.error?.message ?? "Could not upload that image."); return; }
      setVersionId(result.data.id); setImageUrl(result.data.imageUrl); setStatus("succeeded"); await refreshHistory();
    } catch { setStatus("failed"); setError("Could not connect to the upload service."); }
  }

  function downloadImage() {
    if (!imageUrl) return;
    const link = document.createElement("a"); link.href = imageUrl; link.download = `canvas-${versionId ?? "image"}.png`; link.click();
  }

  function startSelection(event: PointerEvent<HTMLDivElement>) {
    if (!imageRef.current || !selectionToolEnabled) return;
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
    let response: Response;
    try { response = await fetch("/api/edit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ versionId, selectionId, prompt: editPrompt, clientRequestId: crypto.randomUUID() }) }); } catch { setStatus("failed"); setError("Could not connect to the edit service."); return; }
    const result = await response.json() as { data?: { jobId: string }; error?: { message: string } };
    if (!response.ok || !result.data) { setStatus("failed"); setError(result.error?.message ?? "Could not start edit."); return; }
    const poll = async () => {
      let jobResponse: Response;
      try { jobResponse = await fetch(`/api/jobs/${result.data!.jobId}`); } catch { setStatus("failed"); setError("Could not read edit status."); return; }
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

  function getImageDimensions(file: File): Promise<{ width: number; height: number } | null> {
    return new Promise((resolve) => {
      const image = new Image();
      image.onload = () => { URL.revokeObjectURL(image.src); resolve({ width: image.naturalWidth, height: image.naturalHeight }); };
      image.onerror = () => resolve(null);
      image.src = URL.createObjectURL(file);
    });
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
          <button className={`tool ${selectionToolEnabled ? "active" : ""}`} type="button" aria-label="Select region tool" aria-pressed={selectionToolEnabled} onClick={() => setSelectionToolEnabled((enabled) => !enabled)}>◌<small>Select region</small></button>
        </aside>
        <div className="editor-main">
          <div className="canvas-stage">{imageUrl ? <div className="image-canvas" onPointerDown={startSelection} onPointerMove={updateSelection} onPointerUp={finishSelection}><img ref={imageRef} className="generated-image" src={imageUrl} alt={prompt || "Canvas image"} draggable={false} />{selection && <div className="selection-box" style={{ left: selection.left, top: selection.top, width: selection.width, height: selection.height }} />}{status === "processing" && <div className="generation-overlay" role="status"><span className="loader" aria-hidden="true" /><strong>{selectionId ? "Applying your edit" : "Generating your image"}</strong><span>Keep this window open while Canvas works.</span></div>}</div> : <div className="canvas-placeholder">{status === "processing" ? <><span className="loader" aria-hidden="true" /><strong>Generating your image...</strong><span>Canvas is creating your image now.</span></> : <><span className="empty-mark">+</span><strong>Your image will appear here</strong><span>Generate an image or upload one to begin.</span><button className="button" type="button" onClick={() => uploadRef.current?.click()}>Upload image</button><input ref={uploadRef} hidden type="file" accept="image/*" onChange={uploadImage} /></>}</div>}</div>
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
          {history.length ? <div className="history-list">{history.map((version) => <button className={`history-item ${version.id === versionId ? "active" : ""}`} type="button" key={version.id} onClick={() => chooseVersion(version)}><img src={version.imageUrl} alt="" /><span><strong>{version.prompt ?? "Uploaded image"}</strong><small>{new Date(version.createdAt).toLocaleString()}</small></span></button>)}</div> : <p className="muted-copy">Your immutable versions will appear here.</p>}
          </> : <>
          <div className="image-actions"><p className="eyebrow">{selectionId ? "Selected region" : "Image ready"}</p><button className="text-button" type="button" onClick={downloadImage}>Download image</button></div>
          <div className="bottom-prompt-row"><textarea placeholder={selectionId ? "Describe what should change..." : "Select a region to start an edit..."} aria-label="Edit prompt" value={editPrompt} onChange={(event) => setEditPrompt(event.target.value)} onKeyDown={(event) => handlePromptKeyDown(event, editImage)} disabled={status === "processing" || !selectionId} /><button className="button" type="button" onClick={editImage} disabled={status === "processing" || !selectionId || editPrompt.trim().length < 3}>{status === "processing" ? "Applying..." : "Apply edit"}<span aria-hidden="true">→</span></button></div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <p className="panel-note">{selectionId ? "Only the selected region will be changed." : "Drag across the part you want to change."}</p>
          <div className="panel-divider" />
          <p className="eyebrow">History</p>
          {history.length ? <div className="history-list">{history.map((version) => <button className={`history-item ${version.id === versionId ? "active" : ""}`} type="button" key={version.id} onClick={() => chooseVersion(version)}><img src={version.imageUrl} alt="" /><span><strong>{version.prompt ?? "Uploaded image"}</strong><small>{new Date(version.createdAt).toLocaleString()}</small></span></button>)}</div> : <p className="muted-copy">Your immutable versions will appear here.</p>}
          </>}
        </aside>
        </div>
      </section>
    </main>
  );
}