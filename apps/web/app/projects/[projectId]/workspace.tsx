"use client";

import Link from "next/link";
import { PointerEvent, useEffect, useRef, useState, useCallback } from "react";

type ProjectVersion = {
  id: string;
  imageUrl: string;
  prompt: string | null;
  createdAt: string;
  width: number;
  height: number;
};

type ToolMode = "brush" | "box" | "eraser";

export default function Workspace({ projectId }: { projectId: string }) {
  // Image and generation state
  const [prompt, setPrompt] = useState("");
  const [editPrompt, setEditPrompt] = useState("");
  const [status, setStatus] = useState<"idle" | "processing" | "succeeded" | "failed">("idle");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [versionId, setVersionId] = useState<string | null>(null);
  const [history, setHistory] = useState<ProjectVersion[]>([]);

  // Masking & Tool State
  const [activeTool, setActiveTool] = useState<ToolMode>("brush");
  const [brushSize, setBrushSize] = useState<number>(32);
  const [hasMaskDrawn, setHasMaskDrawn] = useState<boolean>(false);
  const [selection, setSelection] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  // Colab Backend Settings State
  const [colabUrl, setColabUrl] = useState<string>("");
  const [colabStatus, setColabStatus] = useState<"unchecked" | "online" | "offline">("unchecked");
  const [colabGpuInfo, setColabGpuInfo] = useState<string>("");
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [inferenceSteps, setInferenceSteps] = useState<number>(25);
  const [guidanceScale, setGuidanceScale] = useState<number>(7.5);

  // DOM Refs
  const imageRef = useRef<HTMLImageElement>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const isDrawing = useRef<boolean>(false);
  const lastPoint = useRef<{ x: number; y: number } | null>(null);
  const maskHistory = useRef<ImageData[]>([]);
  const selectionStart = useRef<{ x: number; y: number } | null>(null);
  const selectionValue = useRef<{ left: number; top: number; width: number; height: number } | null>(null);

  // Load project versions and Colab URL from localStorage on mount
  useEffect(() => {
    const savedUrl = localStorage.getItem("colab_backend_url") || "";
    if (savedUrl) {
      setColabUrl(savedUrl);
      testColabConnection(savedUrl);
    }

    fetch(`/api/projects/${projectId}`)
      .then(async (response) => {
        if (!response.ok) return;
        const result = (await response.json()) as {
          data?: { versions: ProjectVersion[]; latestVersion?: ProjectVersion | null };
        };
        const version = result.data?.latestVersion;
        setHistory(result.data?.versions ?? []);
        if (version) {
          setVersionId(version.id);
          setImageUrl(version.imageUrl);
          if (version.prompt) setPrompt(version.prompt);
          setStatus("succeeded");
        }
      })
      .catch(() => undefined);
  }, [projectId]);

  // Sync mask canvas size with loaded image dimensions
  const setupMaskCanvas = useCallback(() => {
    const img = imageRef.current;
    const canvas = maskCanvasRef.current;
    if (!img || !canvas) return;

    const width = img.naturalWidth || img.clientWidth || 800;
    const height = img.naturalHeight || img.clientHeight || 800;

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, width, height);
      }
      setHasMaskDrawn(false);
      maskHistory.current = [];
    }
  }, []);

  useEffect(() => {
    if (imageUrl) {
      const timer = setTimeout(setupMaskCanvas, 100);
      return () => clearTimeout(timer);
    }
  }, [imageUrl, setupMaskCanvas]);

  // Colab connection test helper
  async function testColabConnection(urlToTest?: string) {
    const target = (urlToTest ?? colabUrl).trim().replace(/\/+$/, "");
    if (!target) {
      setColabStatus("unchecked");
      setColabGpuInfo("");
      return;
    }

    try {
      const res = await fetch(`${target}/`, {
        method: "GET",
        headers: { "ngrok-skip-browser-warning": "true" },
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        setColabStatus("online");
        setColabGpuInfo(data.gpu ? `${data.gpu}` : "Online (T4 GPU)");
      } else {
        setColabStatus("offline");
        setColabGpuInfo("HTTP error");
      }
    } catch {
      setColabStatus("offline");
      setColabGpuInfo("Unreachable");
    }
  }

  function handleSaveSettings() {
    const cleaned = colabUrl.trim().replace(/\/+$/, "");
    setColabUrl(cleaned);
    localStorage.setItem("colab_backend_url", cleaned);
    testColabConnection(cleaned);
    setShowSettings(false);
  }

  // ---------------------------------------------------------------------------
  // Canvas Brush Masking Handlers
  // ---------------------------------------------------------------------------
  function getCanvasCoords(event: PointerEvent<HTMLCanvasElement>) {
    const canvas = maskCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY,
    };
  }

  function handlePointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (activeTool === "box") {
      startBoxSelection(event);
      return;
    }

    const canvas = maskCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Save snapshot for undo
    maskHistory.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    if (maskHistory.current.length > 10) maskHistory.current.shift();

    isDrawing.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);

    const pos = getCanvasCoords(event);
    lastPoint.current = pos;

    ctx.beginPath();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    // Scale brush size to natural canvas resolution
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / (rect.width || 1);
    ctx.lineWidth = brushSize * scale;

    if (activeTool === "eraser") {
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "rgba(0,0,0,1)";
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = "rgba(255, 59, 129, 0.65)";
    }

    ctx.moveTo(pos.x, pos.y);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
    setHasMaskDrawn(true);
  }

  function handlePointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (activeTool === "box") {
      updateBoxSelection(event);
      return;
    }

    if (!isDrawing.current || !lastPoint.current) return;
    const canvas = maskCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const pos = getCanvasCoords(event);
    ctx.beginPath();
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / (rect.width || 1);
    ctx.lineWidth = brushSize * scale;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (activeTool === "eraser") {
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "rgba(0,0,0,1)";
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = "rgba(255, 59, 129, 0.65)";
    }

    ctx.moveTo(lastPoint.current.x, lastPoint.current.y);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();

    lastPoint.current = pos;
  }

  function handlePointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (activeTool === "box") {
      finishBoxSelection();
      return;
    }
    isDrawing.current = false;
    lastPoint.current = null;
  }

  function clearMask() {
    const canvas = maskCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasMaskDrawn(false);
    setSelection(null);
    maskHistory.current = [];
  }

  function undoMask() {
    const canvas = maskCanvasRef.current;
    if (!canvas || maskHistory.current.length === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const previous = maskHistory.current.pop();
    if (previous) {
      ctx.putImageData(previous, 0, 0);
    }
  }

  // Box selection handlers
  function startBoxSelection(event: PointerEvent<HTMLCanvasElement>) {
    const canvas = maskCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    selectionStart.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    event.currentTarget.setPointerCapture(event.pointerId);
    const nextSelection = { left: selectionStart.current.x, top: selectionStart.current.y, width: 0, height: 0 };
    selectionValue.current = nextSelection;
    setSelection(nextSelection);
  }

  function updateBoxSelection(event: PointerEvent<HTMLCanvasElement>) {
    if (!selectionStart.current) return;
    const canvas = maskCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, event.clientY - rect.top));
    const start = selectionStart.current;
    const nextSelection = {
      left: Math.min(start.x, x),
      top: Math.min(start.y, y),
      width: Math.abs(x - start.x),
      height: Math.abs(y - start.y),
    };
    selectionValue.current = nextSelection;
    setSelection(nextSelection);
  }

  function finishBoxSelection() {
    selectionStart.current = null;
    if (selectionValue.current && selectionValue.current.width > 5 && selectionValue.current.height > 5) {
      setHasMaskDrawn(true);
    }
  }

  // ---------------------------------------------------------------------------
  // Mask & Image Export Helpers (Base64 Binary Mask)
  // ---------------------------------------------------------------------------
  async function exportBaseImageBase64(): Promise<string> {
    const img = imageRef.current;
    if (!img) throw new Error("No base image on canvas");

    const tempCanvas = document.createElement("canvas");
    tempCanvas.width = img.naturalWidth || img.clientWidth || 1024;
    tempCanvas.height = img.naturalHeight || img.clientHeight || 1024;
    const ctx = tempCanvas.getContext("2d");
    if (!ctx) throw new Error("Could not create canvas context");

    // Render clean RGB image
    ctx.drawImage(img, 0, 0, tempCanvas.width, tempCanvas.height);
    const dataUrl = tempCanvas.toDataURL("image/png");
    return dataUrl.split(",")[1];
  }

  function exportBinaryMaskBase64(): string {
    const img = imageRef.current;
    const maskCanvas = maskCanvasRef.current;
    if (!img) throw new Error("No image reference");

    const width = img.naturalWidth || 1024;
    const height = img.naturalHeight || 1024;

    const binaryCanvas = document.createElement("canvas");
    binaryCanvas.width = width;
    binaryCanvas.height = height;
    const ctx = binaryCanvas.getContext("2d");
    if (!ctx) throw new Error("Could not create binary mask context");

    // 1. Fill entire canvas with black (0, 0, 0) = keep area
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, width, height);

    // 2. If box selection is used, draw white rectangle
    if (selection && selection.width > 5 && selection.height > 5 && activeTool === "box") {
      const rect = maskCanvas ? maskCanvas.getBoundingClientRect() : { width, height };
      const scaleX = width / rect.width;
      const scaleY = height / rect.height;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(
        Math.round(selection.left * scaleX),
        Math.round(selection.top * scaleY),
        Math.round(selection.width * scaleX),
        Math.round(selection.height * scaleY),
      );
    } else if (maskCanvas) {
      // 3. Extract painted brush mask and convert painted pixels (alpha > 0) to pure white
      const userMaskCtx = maskCanvas.getContext("2d");
      if (userMaskCtx) {
        const maskData = userMaskCtx.getImageData(0, 0, maskCanvas.width, maskCanvas.height);
        const binaryData = ctx.createImageData(width, height);
        const totalPixels = width * height;

        for (let i = 0; i < totalPixels; i++) {
          const srcAlpha = maskData.data[i * 4 + 3];
          const destIdx = i * 4;
          if (srcAlpha > 15) {
            binaryData.data[destIdx] = 255;     // R
            binaryData.data[destIdx + 1] = 255; // G
            binaryData.data[destIdx + 2] = 255; // B
            binaryData.data[destIdx + 3] = 255; // A
          } else {
            binaryData.data[destIdx] = 0;
            binaryData.data[destIdx + 1] = 0;
            binaryData.data[destIdx + 2] = 0;
            binaryData.data[destIdx + 3] = 255;
          }
        }
        ctx.putImageData(binaryData, 0, 0);
      }
    }

    const dataUrl = binaryCanvas.toDataURL("image/png");
    return dataUrl.split(",")[1];
  }

  // ---------------------------------------------------------------------------
  // Tier 1: Text-to-Image Generation (Pollinations.ai via API)
  // ---------------------------------------------------------------------------
  async function generateImage() {
    if (prompt.trim().length < 3) return;
    setStatus("processing");
    setError("");

    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          prompt,
          aspectRatio: "1:1",
          clientRequestId: crypto.randomUUID(),
        }),
      });

      const result = (await response.json()) as {
        data?: { jobId: string };
        error?: { message: string };
      };

      if (!response.ok || !result.data) {
        setStatus("failed");
        setError(result.error?.message ?? "Could not start generation.");
        return;
      }

      // Poll generation job status
      const poll = async () => {
        try {
          const jobResponse = await fetch(`/api/jobs/${result.data!.jobId}`);
          const job = (await jobResponse.json()) as {
            data?: { status: string; versionId: string | null; errorMessage: string | null };
          };

          if (job.data?.status === "SUCCEEDED" && job.data.versionId) {
            setVersionId(job.data.versionId);
            setImageUrl(`/api/images/${job.data.versionId}`);
            setStatus("succeeded");
            clearMask();
            refreshHistory();
            return;
          }
          if (job.data?.status === "FAILED") {
            setStatus("failed");
            setError(job.data.errorMessage ?? "Generation failed.");
            return;
          }
          window.setTimeout(poll, 400);
        } catch {
          setStatus("failed");
          setError("Could not read generation status.");
        }
      };

      window.setTimeout(poll, 400);
    } catch {
      setStatus("failed");
      setError("Could not connect to the generation service.");
    }
  }

  // ---------------------------------------------------------------------------
  // Tier 2: Selected-Area Editing / Inpainting Bridge Module
  // ---------------------------------------------------------------------------
  async function editSelectedArea() {
    if (!imageUrl || editPrompt.trim().length < 3) return;
    if (!hasMaskDrawn && !selection) {
      setError("Please paint or select a region on the canvas first.");
      return;
    }

    setStatus("processing");
    setError("");

    try {
      // Step a-c: Export base image & binary mask to Base64
      const image_base64 = await exportBaseImageBase64();
      const mask_base64 = exportBinaryMaskBase64();

      // Check if direct Colab Backend URL is configured
      const activeColabUrl = colabUrl.trim().replace(/\/+$/, "");

      if (activeColabUrl) {
        // Direct Colab ngrok inpainting bridge POST
        console.info(`[Bridge] Sending inpaint request directly to Colab: ${activeColabUrl}/inpaint`);
        const colabResponse = await fetch(`${activeColabUrl}/inpaint`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "ngrok-skip-browser-warning": "true",
          },
          body: JSON.stringify({
            prompt: editPrompt,
            image_base64,
            mask_base64,
            num_inference_steps: inferenceSteps,
            guidance_scale: guidanceScale,
          }),
        });

        if (!colabResponse.ok) {
          const errDetail = await colabResponse.text().catch(() => "");
          throw new Error(`Colab backend returned HTTP ${colabResponse.status}: ${errDetail.slice(0, 200)}`);
        }

        const colabData = (await colabResponse.json()) as { status: string; image_base64: string };
        if (!colabData.image_base64 || colabData.status !== "success") {
          throw new Error("Colab server returned an invalid inpainting response.");
        }

        // Save result image to project storage to persist version history
        const blob = await fetch(`data:image/png;base64,${colabData.image_base64}`).then((res) => res.blob());
        const formData = new FormData();
        formData.append("image", blob, "inpaint_result.png");
        formData.append("width", String(imageRef.current?.naturalWidth || 1024));
        formData.append("height", String(imageRef.current?.naturalHeight || 1024));

        const uploadRes = await fetch(`/api/projects/${projectId}/upload`, {
          method: "POST",
          body: formData,
        });

        if (uploadRes.ok) {
          const uploadData = (await uploadRes.json()) as { data?: { id: string; imageUrl: string } };
          if (uploadData.data) {
            setVersionId(uploadData.data.id);
            setImageUrl(uploadData.data.imageUrl);
          } else {
            setImageUrl(`data:image/png;base64,${colabData.image_base64}`);
          }
        } else {
          setImageUrl(`data:image/png;base64,${colabData.image_base64}`);
        }

        clearMask();
        setStatus("succeeded");
        refreshHistory();
        return;
      }

      // Fallback: Use backend pipeline (/api/selections + /api/edit)
      const bbox = selection
        ? {
            x: Math.round(selection.left),
            y: Math.round(selection.top),
            width: Math.round(selection.width),
            height: Math.round(selection.height),
          }
        : {
            x: 0,
            y: 0,
            width: imageRef.current?.naturalWidth || 1024,
            height: imageRef.current?.naturalHeight || 1024,
          };

      const selRes = await fetch("/api/selections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          versionId,
          type: activeTool === "box" ? "REGION" : "BRUSH",
          bbox,
          maskBase64: mask_base64,
        }),
      });

      const selData = (await selRes.json()) as { data?: { id: string }; error?: { message: string } };
      if (!selRes.ok || !selData.data) {
        throw new Error(selData.error?.message ?? "Could not save mask selection.");
      }

      const editRes = await fetch("/api/edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          versionId,
          selectionId: selData.data.id,
          prompt: editPrompt,
          clientRequestId: crypto.randomUUID(),
        }),
      });

      const editData = (await editRes.json()) as { data?: { jobId: string }; error?: { message: string } };
      if (!editRes.ok || !editData.data) {
        throw new Error(editData.error?.message ?? "Could not start edit job.");
      }

      const poll = async () => {
        try {
          const jobRes = await fetch(`/api/jobs/${editData.data!.jobId}`);
          const job = (await jobRes.json()) as {
            data?: { status: string; versionId: string | null; errorMessage: string | null };
          };

          if (job.data?.status === "SUCCEEDED" && job.data.versionId) {
            setVersionId(job.data.versionId);
            setImageUrl(`/api/images/${job.data.versionId}`);
            setStatus("succeeded");
            clearMask();
            refreshHistory();
            return;
          }
          if (job.data?.status === "FAILED") {
            setStatus("failed");
            setError(job.data.errorMessage ?? "Edit job failed.");
            return;
          }
          window.setTimeout(poll, 400);
        } catch {
          setStatus("failed");
          setError("Could not read edit job status.");
        }
      };

      window.setTimeout(poll, 400);
    } catch (err) {
      setStatus("failed");
      setError(err instanceof Error ? err.message : "Inpainting failed.");
    }
  }

  async function refreshHistory() {
    const response = await fetch(`/api/projects/${projectId}`);
    if (!response.ok) return;
    const result = (await response.json()) as { data?: { versions: ProjectVersion[] } };
    setHistory(result.data?.versions ?? []);
  }

  function chooseVersion(version: ProjectVersion) {
    setVersionId(version.id);
    setImageUrl(version.imageUrl);
    setPrompt(version.prompt ?? "");
    clearMask();
    setError("");
    setStatus("succeeded");
  }

  function downloadImage() {
    if (!imageUrl) return;
    const link = document.createElement("a");
    link.href = imageUrl;
    link.download = `hybrid-canvas-${versionId ?? "image"}.png`;
    link.click();
  }

  async function uploadImage(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setStatus("processing");
    setError("");

    const img = new Image();
    img.onload = async () => {
      URL.revokeObjectURL(img.src);
      const form = new FormData();
      form.append("image", file);
      form.append("width", String(img.naturalWidth));
      form.append("height", String(img.naturalHeight));

      try {
        const response = await fetch(`/api/projects/${projectId}/upload`, {
          method: "POST",
          body: form,
        });
        const result = (await response.json()) as {
          data?: { id: string; imageUrl: string };
          error?: { message: string };
        };
        if (!response.ok || !result.data) {
          setStatus("failed");
          setError(result.error?.message ?? "Could not upload image.");
          return;
        }
        setVersionId(result.data.id);
        setImageUrl(result.data.imageUrl);
        clearMask();
        setStatus("succeeded");
        await refreshHistory();
      } catch {
        setStatus("failed");
        setError("Could not connect to the upload service.");
      }
    };
    img.onerror = () => {
      setStatus("failed");
      setError("Invalid image file.");
    };
    img.src = URL.createObjectURL(file);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>, action: () => void) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      action();
    }
  }

  return (
    <main className="editor-shell">
      {/* Top Header Bar */}
      <header className="editor-topbar">
        <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
          <Link className="brand" href="/projects">
            <span className="brand-mark">C</span> Canvas
          </Link>
          <span className="project-breadcrumb">/ Project {projectId.slice(0, 8)}</span>
        </div>

        <div className="topbar-controls">
          {/* Colab Ngrok Status Pill & Settings Trigger */}
          <button
            className="colab-status-pill"
            type="button"
            onClick={() => setShowSettings(true)}
            title="Configure Colab SD Inpainting Backend"
          >
            <span
              className={`dot ${colabStatus === "online" ? "online" : colabStatus === "offline" ? "offline" : ""}`}
            />
            <span>
              {colabStatus === "online"
                ? `Colab GPU: ${colabGpuInfo || "Connected"}`
                : colabStatus === "offline"
                ? "Colab: Disconnected"
                : "Colab Backend: Configure"}
            </span>
            <small style={{ opacity: 0.6 }}>⚙️</small>
          </button>

          {imageUrl && (
            <button className="text-button" type="button" onClick={downloadImage}>
              Download PNG
            </button>
          )}
        </div>
      </header>

      {/* Main Studio Area */}
      <section className={`editor-layout ${imageUrl ? "has-image" : ""}`} aria-label="Image editor workspace">
        {/* Tool Rail Sidebar */}
        <aside className="tool-rail" aria-label="Editor tools">
          <button
            className={`tool ${activeTool === "brush" ? "active" : ""}`}
            type="button"
            aria-label="Brush Mask Tool"
            title="Paint Inpainting Mask"
            onClick={() => setActiveTool("brush")}
          >
            🖌️
            <small>Brush</small>
          </button>

          <button
            className={`tool ${activeTool === "eraser" ? "active" : ""}`}
            type="button"
            aria-label="Eraser Tool"
            title="Erase Mask"
            onClick={() => setActiveTool("eraser")}
          >
            🧹
            <small>Eraser</small>
          </button>

          <button
            className={`tool ${activeTool === "box" ? "active" : ""}`}
            type="button"
            aria-label="Box Region Tool"
            title="Select Rectangle Area"
            onClick={() => setActiveTool("box")}
          >
            ⬚
            <small>Box</small>
          </button>

          <div className="tool-divider" />

          {hasMaskDrawn && (
            <>
              <button
                className="tool"
                type="button"
                aria-label="Undo Stroke"
                title="Undo Last Stroke"
                onClick={undoMask}
              >
                ↩️
                <small>Undo</small>
              </button>

              <button
                className="tool"
                type="button"
                aria-label="Clear Mask"
                title="Clear Entire Mask"
                onClick={clearMask}
              >
                🗑️
                <small>Clear</small>
              </button>
            </>
          )}
        </aside>

        {/* Editor Main Canvas Stage */}
        <div className="editor-main">
          <div className="canvas-stage">
            {imageUrl ? (
              <div className="image-canvas">
                <img
                  ref={imageRef}
                  className="generated-image"
                  src={imageUrl}
                  alt={prompt || "Canvas Image"}
                  draggable={false}
                  onLoad={setupMaskCanvas}
                />

                {/* Freehand Mask Drawing Overlay Canvas */}
                <canvas
                  ref={maskCanvasRef}
                  className="mask-canvas"
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                />

                {/* Box Selection Overlay */}
                {selection && activeTool === "box" && (
                  <div
                    className="selection-box"
                    style={{
                      left: selection.left,
                      top: selection.top,
                      width: selection.width,
                      height: selection.height,
                    }}
                  />
                )}

                {/* Loading State Overlay */}
                {status === "processing" && (
                  <div className="generation-overlay" role="status">
                    <span className="loader" aria-hidden="true" />
                    <strong>{hasMaskDrawn ? "Inpainting Selected Area..." : "Generating Base Image..."}</strong>
                    <span>
                      {hasMaskDrawn
                        ? "Running Stable Diffusion Inpainting on Colab T4 GPU."
                        : "Pollinations.ai is generating your scene."}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="canvas-placeholder">
                {status === "processing" ? (
                  <>
                    <span className="loader" aria-hidden="true" />
                    <strong>Generating Base Image...</strong>
                    <span>Creating your image with Pollinations.ai (Flux).</span>
                  </>
                ) : (
                  <>
                    <span className="empty-mark">+</span>
                    <strong>Start Your Canvas</strong>
                    <span>Generate a new image with Pollinations or upload an existing image.</span>
                    <div style={{ display: "flex", gap: "10px", marginTop: "12px" }}>
                      <button className="button" type="button" onClick={() => uploadRef.current?.click()}>
                        Upload Image
                      </button>
                      <input ref={uploadRef} hidden type="file" accept="image/*" onChange={uploadImage} />
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Bottom Prompt / Action Panel */}
          <aside className={`prompt-panel ${imageUrl ? "bottom-prompt" : ""}`}>
            {!imageUrl ? (
              <>
                <p className="eyebrow">Tier 1: Base Generation (Pollinations.ai)</p>
                <h1>Describe an image</h1>
                <textarea
                  placeholder="A cinematic photograph of a futuristic cyberpunk city with neon lights..."
                  aria-label="Image prompt"
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  onKeyDown={(event) => handleKeyDown(event, generateImage)}
                  disabled={status === "processing"}
                />
                <button
                  className="button full-width"
                  type="button"
                  onClick={generateImage}
                  disabled={status === "processing" || prompt.trim().length < 3}
                >
                  {status === "processing" ? "Generating..." : "Generate Base Image"} <span>→</span>
                </button>
                {error && (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                )}
                <p className="panel-note">
                  Generated images use Pollinations.ai FLUX (100% free, no quota limits). Once generated, paint a mask to
                  edit any specific area with Colab GPU inpainting.
                </p>
              </>
            ) : (
              <>
                {/* Brush Size & Mask Status Controls */}
                <div className="bottom-prompt-controls">
                  <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                    <span className={`mask-status-badge ${hasMaskDrawn ? "active" : ""}`}>
                      {hasMaskDrawn ? "Mask Painted (Ready to Edit)" : "Paint on Image to Select Area"}
                    </span>

                    {activeTool !== "box" && (
                      <div className="brush-controls-bar">
                        <label htmlFor="brush-size-input">
                          Brush Size: <strong>{brushSize}px</strong>
                        </label>
                        <input
                          id="brush-size-input"
                          type="range"
                          min="6"
                          max="100"
                          value={brushSize}
                          onChange={(e) => setBrushSize(Number(e.target.value))}
                        />
                      </div>
                    )}
                  </div>

                  {hasMaskDrawn && (
                    <button className="text-button" type="button" onClick={clearMask}>
                      Clear Selection
                    </button>
                  )}
                </div>

                {/* Inpainting Prompt & Submit Row */}
                <div className="bottom-prompt-row">
                  <textarea
                    placeholder={
                      hasMaskDrawn
                        ? "Describe what to put in the painted area (e.g. 'a glowing crystal orb')..."
                        : "Paint a mask over any area first, then describe the edit..."
                    }
                    aria-label="Edit Prompt"
                    value={editPrompt}
                    onChange={(event) => setEditPrompt(event.target.value)}
                    onKeyDown={(event) => handleKeyDown(event, editSelectedArea)}
                    disabled={status === "processing" || !hasMaskDrawn}
                  />
                  <button
                    className="button"
                    type="button"
                    onClick={editSelectedArea}
                    disabled={status === "processing" || !hasMaskDrawn || editPrompt.trim().length < 3}
                  >
                    {status === "processing" ? (
                      <>
                        <span className="spinner" /> Inpainting...
                      </>
                    ) : (
                      <>
                        Edit Selected Area <span>✨</span>
                      </>
                    )}
                  </button>
                </div>

                {error && (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                )}

                <div className="panel-divider" />
                <p className="eyebrow">Version History</p>
                {history.length ? (
                  <div className="history-list">
                    {history.map((version) => (
                      <button
                        className={`history-item ${version.id === versionId ? "active" : ""}`}
                        type="button"
                        key={version.id}
                        onClick={() => chooseVersion(version)}
                      >
                        <img src={version.imageUrl} alt="" />
                        <span>
                          <strong>{version.prompt ?? "Image Version"}</strong>
                          <small>{new Date(version.createdAt).toLocaleTimeString()}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="muted-copy">Your immutable versions will appear here.</p>
                )}
              </>
            )}
          </aside>
        </div>
      </section>

      {/* Colab Ngrok Server Configuration Modal */}
      {showSettings && (
        <div className="settings-modal-backdrop" onClick={() => setShowSettings(false)}>
          <div className="settings-modal" onClick={(e) => e.stopPropagation()}>
            <h2>Colab Inpainting Backend (Tier 2)</h2>
            <p>
              Connect to your Google Colab T4 GPU backend running <code>colab_server.py</code> over an ngrok tunnel for
              fast Stable Diffusion inpainting.
            </p>

            <div className="settings-field">
              <label htmlFor="colab-url-input">Ngrok Public URL (COLAB_BACKEND_URL)</label>
              <input
                id="colab-url-input"
                type="url"
                placeholder="https://xxxx-xx-xx-xx.ngrok-free.app"
                value={colabUrl}
                onChange={(e) => setColabUrl(e.target.value)}
              />
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
              <div className="settings-field">
                <label>Inference Steps ({inferenceSteps})</label>
                <input
                  type="range"
                  min="15"
                  max="50"
                  value={inferenceSteps}
                  onChange={(e) => setInferenceSteps(Number(e.target.value))}
                />
              </div>
              <div className="settings-field">
                <label>Guidance Scale ({guidanceScale})</label>
                <input
                  type="range"
                  min="3.0"
                  max="15.0"
                  step="0.5"
                  value={guidanceScale}
                  onChange={(e) => setGuidanceScale(Number(e.target.value))}
                />
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: "8px" }}>
              <button
                className="text-button"
                type="button"
                onClick={() => testColabConnection(colabUrl)}
              >
                🔄 Test Connection
              </button>
              <span className={`mask-status-badge ${colabStatus === "online" ? "ready" : ""}`}>
                {colabStatus === "online" ? `🟢 ${colabGpuInfo || "Online"}` : colabStatus === "offline" ? "🔴 Offline" : "⚪ Not tested"}
              </span>
            </div>

            <div className="settings-actions">
              <button className="text-button" type="button" onClick={() => setShowSettings(false)}>
                Cancel
              </button>
              <button className="button" style={{ marginTop: 0 }} type="button" onClick={handleSaveSettings}>
                Save Settings
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}