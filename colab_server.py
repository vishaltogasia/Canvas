"""
Google Colab Inpainting Backend Server
=======================================
Runs Stable Diffusion Inpainting on a free Google Colab T4 GPU
and exposes a FastAPI /inpaint endpoint over an ngrok public tunnel.

Usage:
------
- In Python / Terminal:
  python colab_server.py --ngrok-token "YOUR_TOKEN"

- In Google Colab Notebook Cell:
  import colab_server
  await colab_server.start_colab("YOUR_TOKEN")
"""

import argparse
import asyncio
import base64
import io
import os
import sys
import threading
import torch
import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from PIL import Image
from diffusers import AutoPipelineForInpainting

# ---------------------------------------------------------------------------
# Pydantic Schemas
# ---------------------------------------------------------------------------

class InpaintRequest(BaseModel):
    prompt: str = Field(..., description="Text description of the desired edit")
    image_base64: str = Field(..., description="Base64-encoded RGB base image")
    mask_base64: str = Field(..., description="Base64-encoded Grayscale/Binary mask (white=edit, black=keep)")
    num_inference_steps: int = Field(25, ge=1, le=100, description="Inference steps (default: 25)")
    guidance_scale: float = Field(7.5, ge=1.0, le=20.0, description="Classifier-free guidance scale (default: 7.5)")


class InpaintResponse(BaseModel):
    status: str
    image_base64: str


# ---------------------------------------------------------------------------
# Utility Functions
# ---------------------------------------------------------------------------

def decode_base64_image(base64_str: str) -> Image.Image:
    """Decodes a base64 string (with or without data URL prefix) to a PIL Image."""
    if "," in base64_str:
        base64_str = base64_str.split(",", 1)[1]
    image_bytes = base64.b64decode(base64_str)
    return Image.open(io.BytesIO(image_bytes))


def encode_image_to_base64(image: Image.Image, format: str = "PNG") -> str:
    """Encodes a PIL Image to a pure base64 string."""
    buffered = io.BytesIO()
    image.save(buffered, format=format)
    return base64.b64encode(buffered.getvalue()).decode("utf-8")


def normalize_dimension(val: int) -> int:
    """Ensures image dimension is divisible by 8 for Stable Diffusion VAE."""
    return max(64, (val // 8) * 8)


def prepare_images(base_img: Image.Image, mask_img: Image.Image, max_side: int = 1024):
    """
    Normalizes images:
    - Converts base_img to RGB
    - Converts mask_img to grayscale (L)
    - Resizes so width and height are divisible by 8 while keeping aspect ratio
    - Ensures base and mask have identical dimensions
    """
    base_rgb = base_img.convert("RGB")
    mask_l = mask_img.convert("L")

    orig_w, orig_h = base_rgb.size
    
    scale = 1.0
    if max(orig_w, orig_h) > max_side:
        scale = max_side / float(max(orig_w, orig_h))
    
    target_w = normalize_dimension(int(orig_w * scale))
    target_h = normalize_dimension(int(orig_h * scale))

    base_resized = base_rgb.resize((target_w, target_h), Image.Resampling.LANCZOS)
    mask_resized = mask_l.resize((target_w, target_h), Image.Resampling.NEAREST)

    return base_resized, mask_resized, (orig_w, orig_h)


# ---------------------------------------------------------------------------
# App & Pipeline Initialization
# ---------------------------------------------------------------------------

app = FastAPI(
    title="SD Inpainting Colab Backend",
    description="Remote Stable Diffusion Inpainting Server for Two-Tier Hybrid Architecture",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

pipe = None
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
DTYPE = torch.float16 if torch.cuda.is_available() else torch.float32


def load_pipeline():
    global pipe
    if pipe is not None:
        return pipe

    print(f"[*] Loading Stable Diffusion Inpainting model on device: {DEVICE} (dtype: {DTYPE})...")
    model_id = "stable-diffusion-v1-5/stable-diffusion-inpainting"
    
    try:
        pipe = AutoPipelineForInpainting.from_pretrained(
            model_id,
            torch_dtype=DTYPE,
            safety_checker=None,
        )
    except Exception as e:
        print(f"[!] Warning: Standard pipeline load ({e})")
        pipe = AutoPipelineForInpainting.from_pretrained(
            model_id,
            torch_dtype=DTYPE,
        )

    pipe = pipe.to(DEVICE)
    if DEVICE == "cuda":
        pipe.enable_attention_slicing()
        print("[*] Attention slicing enabled for optimized T4 memory usage.")
    print("[*] Pipeline loaded successfully and ready for inference.")
    return pipe


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@app.get("/")
def health_check():
    return {
        "status": "online",
        "service": "colab-sd-inpainting",
        "device": DEVICE,
        "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else "CPU",
    }


@app.post("/inpaint", response_model=InpaintResponse)
async def inpaint(request: InpaintRequest):
    try:
        pipeline = load_pipeline()

        base_image = decode_base64_image(request.image_base64)
        mask_image = decode_base64_image(request.mask_base64)

        prepared_base, prepared_mask, original_dims = prepare_images(base_image, mask_image)

        print(f"[*] Inpainting prompt: '{request.prompt}' | Resolution: {prepared_base.size} | Steps: {request.num_inference_steps}")

        with torch.inference_mode():
            result = pipeline(
                prompt=request.prompt,
                image=prepared_base,
                mask_image=prepared_mask,
                num_inference_steps=request.num_inference_steps,
                guidance_scale=request.guidance_scale,
            ).images[0]

        if result.size != original_dims:
            result = result.resize(original_dims, Image.Resampling.LANCZOS)

        output_b64 = encode_image_to_base64(result, format="PNG")

        return InpaintResponse(
            status="success",
            image_base64=output_b64,
        )

    except Exception as e:
        print(f"[!] Inpainting error: {e}", file=sys.stderr)
        raise HTTPException(status_code=500, detail=str(e))


# ---------------------------------------------------------------------------
# Runner for CLI & Notebooks
# ---------------------------------------------------------------------------

def setup_ngrok_tunnel(port: int = 8000, ngrok_token: str = None) -> str:
    token = ngrok_token or os.environ.get("NGROK_AUTHTOKEN")
    if token:
        from pyngrok import ngrok
        ngrok.set_auth_token(token)
        # Close any existing tunnels
        try:
            ngrok.kill()
        except Exception:
            pass
        tunnel = ngrok.connect(port)
        public_url = tunnel.public_url
        print("=" * 70)
        print("🚀 GOOGLE COLAB INPAINTING BACKEND READY!")
        print(f"🔗 Public URL: {public_url}")
        print(f"👉 Copy this URL and paste it into your web app settings:")
        print(f"   COLAB_BACKEND_URL={public_url}")
        print("=" * 70)
        return public_url
    else:
        print(f"[!] Running on port {port} without ngrok public tunnel.")
        return f"http://localhost:{port}"


async def start_colab(ngrok_token: str = None, port: int = 8000):
    """Call this inside a Colab notebook cell using `await start_colab(...)`"""
    setup_ngrok_tunnel(port=port, ngrok_token=ngrok_token)
    load_pipeline()
    config = uvicorn.Config(app=app, host="0.0.0.0", port=port, log_level="info")
    server = uvicorn.Server(config)
    await server.serve()


def run_server(port: int = 8000, ngrok_token: str = None):
    setup_ngrok_tunnel(port=port, ngrok_token=ngrok_token)
    load_pipeline()
    config = uvicorn.Config(app=app, host="0.0.0.0", port=port, log_level="info")
    server = uvicorn.Server(config)
    
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        loop = None

    if loop and loop.is_running():
        # Inside Jupyter / Colab
        loop.create_task(server.serve())
    else:
        server.run()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="SD Inpainting Colab Server with Ngrok")
    parser.add_argument("--port", type=int, default=8000, help="Port to run FastAPI on (default: 8000)")
    parser.add_argument("--ngrok-token", type=str, default=None, help="Ngrok authentication token")
    args = parser.parse_args()

    run_server(port=args.port, ngrok_token=args.ngrok_token)
