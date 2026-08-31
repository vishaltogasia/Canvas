import OpenAI, { toFile } from "openai";
import sharp from "sharp";
import type {
  EditRequest,
  GenerateRequest,
  GenerateResult,
  ImageProvider,
} from "./index";

// ---------------------------------------------------------------------------
// Infinall LLM Gateway — gpt-image-2 provider
//
// OpenAI-compatible gateway at https://llm.ganeshnayak.in
// See LLM-GATEWAY-GUIDE.md for full documentation.
// ---------------------------------------------------------------------------

const INFINALL_BASE_URL = "https://llm.ganeshnayak.in/v1";
const INFINALL_MODEL = "gpt-image-2";
const REQUEST_TIMEOUT_MS = 180_000; // 180s as recommended by gateway docs
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 3000;

/** Map aspect-ratio strings or dimensions to gateway-supported size values. */
function resolveSize(aspectRatioOrWidth: string | number, height?: number): "1024x1024" | "1536x1024" | "1024x1536" {
  if (typeof aspectRatioOrWidth === "number" && typeof height === "number") {
    const ratio = aspectRatioOrWidth / height;
    if (ratio >= 1.3) return "1536x1024";
    if (ratio <= 0.77) return "1024x1536";
    return "1024x1024";
  }

  const ratioStr = String(aspectRatioOrWidth);
  switch (ratioStr) {
    case "16:9":
    case "3:2":
      return "1536x1024";
    case "9:16":
    case "2:3":
      return "1024x1536";
    default:
      return "1024x1024";
  }
}

function parseDimensions(size: string): { width: number; height: number } {
  const [w, h] = size.split("x").map(Number);
  return { width: w, height: h };
}

export class InfinallProvider implements ImageProvider {
  private readonly client: OpenAI;

  constructor(apiKey: string) {
    this.client = new OpenAI({
      apiKey,
      baseURL: INFINALL_BASE_URL,
      timeout: REQUEST_TIMEOUT_MS,
    });
  }

  // ---------------------------------------------------------------------------
  // Image Generation (Text-to-Image)
  // ---------------------------------------------------------------------------
  async generate(request: GenerateRequest): Promise<GenerateResult> {
    const size = resolveSize(request.aspectRatio);
    const { width, height } = parseDimensions(size);

    const response = await this.withRetry("generate", async () => {
      return this.client.images.generate({
        model: INFINALL_MODEL,
        prompt: request.prompt,
        n: 1,
        size,
        quality: "medium",
      });
    });

    const b64 = response.data?.[0]?.b64_json;
    if (!b64) {
      throw new Error(
        "Infinall gateway did not return base64 image data. " +
        "Check your INFINALL_API_KEY and model access.",
      );
    }

    const rawBytes = Buffer.from(b64, "base64");
    const pngBuffer = await sharp(rawBytes).png().toBuffer();
    const metadata = await sharp(pngBuffer).metadata();

    return {
      contentType: "image/png",
      bytes: new Uint8Array(pngBuffer),
      width: metadata.width ?? width,
      height: metadata.height ?? height,
      model: INFINALL_MODEL,
    };
  }

  // ---------------------------------------------------------------------------
  // Image Inpainting (Native Image Editing with OpenAI-compatible endpoint)
  //
  // 1. Sends the source image + transparent-alpha mask directly to images.edit()
  //    so gpt-image-2 has full visual awareness of the real image.
  // 2. Uses clean edit prompt describing the requested change.
  // 3. Runs applyMaskedComposite() as a safety net ensuring 100% pixel
  //    preservation outside the user's selected mask.
  // ---------------------------------------------------------------------------
  async edit(request: EditRequest): Promise<GenerateResult> {
    const targetWidth = Math.max(1, Math.round(request.width));
    const targetHeight = Math.max(1, Math.round(request.height));
    const size = resolveSize(targetWidth, targetHeight);

    // 1. Prepare source image as RGBA PNG
    const sourcePng = await sharp(Buffer.from(request.sourceBytes))
      .resize(targetWidth, targetHeight, { fit: "fill" })
      .png()
      .toBuffer();

    // 2. Prepare OpenAI-compliant mask PNG (alpha = 0 for edit area, alpha = 255 for keep area)
    const openAiMaskPng = await createOpenAiEditMask(
      request.maskBytes,
      targetWidth,
      targetHeight,
      request.bbox,
    );

    // 3. Construct File objects for OpenAI SDK
    const imageFile = await toFile(sourcePng, "source.png", { type: "image/png" });
    const maskFile = await toFile(openAiMaskPng, "mask.png", { type: "image/png" });

    // 4. Use clean, direct edit prompt (focused on the change)
    const editPrompt = request.prompt.trim();

    console.info(
      `[InfinallProvider] Calling native images.edit() with gpt-image-2:\n  -> Prompt: "${editPrompt}"\n  -> Size: ${size}`,
    );

    const response = await this.withRetry("edit", async () => {
      return this.client.images.edit({
        model: INFINALL_MODEL,
        image: imageFile,
        mask: maskFile,
        prompt: editPrompt,
        n: 1,
        size,
      });
    });

    const b64 = response.data?.[0]?.b64_json;
    if (!b64) {
      throw new Error(
        "Infinall images.edit did not return base64 image data. " +
        "Check your INFINALL_API_KEY and model access.",
      );
    }

    const editedBytes = Buffer.from(b64, "base64");

    // 5. Composite ONLY the masked region back onto original image as a safety net
    const compositeBytes = await applyMaskedComposite(
      request.sourceBytes,
      editedBytes,
      request.maskBytes,
      targetWidth,
      targetHeight,
      request.bbox,
    );

    return {
      contentType: "image/png",
      bytes: new Uint8Array(compositeBytes),
      width: targetWidth,
      height: targetHeight,
      model: INFINALL_MODEL,
    };
  }

  // ---------------------------------------------------------------------------
  // Retry helper
  // ---------------------------------------------------------------------------
  private async withRetry<T>(operation: string, fn: () => Promise<T>): Promise<T> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        return await fn();
      } catch (error) {
        const isRetryable = this.isRetryableError(error);
        if (!isRetryable || attempt === MAX_ATTEMPTS) {
          throw error;
        }
        console.warn(
          `[InfinallProvider] Retrying ${operation} after error ` +
          `(attempt ${attempt + 1}/${MAX_ATTEMPTS}): ` +
          `${error instanceof Error ? error.message : String(error)}`,
        );
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      }
    }
    throw new Error(`Infinall ${operation} exhausted retry attempts.`);
  }

  private isRetryableError(error: unknown): boolean {
    if (error instanceof OpenAI.APIError) {
      return [408, 429, 500, 502, 503, 504].includes(error.status);
    }
    if (error instanceof Error) {
      return /timeout|ECONNRESET|ECONNREFUSED|socket hang up/i.test(error.message);
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Creates an OpenAI-compliant inpainting mask:
 * - Transparent (alpha = 0) = area to be edited/replaced by model
 * - Opaque (alpha = 255) = area to keep/preserve
 */
async function createOpenAiEditMask(
  maskBytes: Uint8Array | undefined,
  width: number,
  height: number,
  bbox: { x: number; y: number; width: number; height: number },
): Promise<Buffer> {
  const totalPixels = width * height;
  const rawRgba = Buffer.alloc(totalPixels * 4);

  if (maskBytes && maskBytes.length > 0) {
    try {
      const grayscale = await sharp(Buffer.from(maskBytes))
        .resize(width, height, { fit: "fill" })
        .grayscale()
        .raw()
        .toBuffer();

      for (let i = 0; i < totalPixels; i++) {
        const val = grayscale[i] ?? 0;
        const isEditArea = val > 128; // White (255) in canvas mask = user wants to edit this area
        const idx = i * 4;
        rawRgba[idx] = 0;
        rawRgba[idx + 1] = 0;
        rawRgba[idx + 2] = 0;
        rawRgba[idx + 3] = isEditArea ? 0 : 255; // Alpha 0 = edit, Alpha 255 = keep
      }

      return sharp(rawRgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
    } catch {
      // fallback to bbox
    }
  }

  // Fallback to bounding box
  const x0 = Math.max(0, Math.round(bbox.x));
  const y0 = Math.max(0, Math.round(bbox.y));
  const x1 = Math.min(width, Math.round(bbox.x + bbox.width));
  const y1 = Math.min(height, Math.round(bbox.y + bbox.height));

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const i = py * width + px;
      const inBbox = px >= x0 && px < x1 && py >= y0 && py < y1;
      const idx = i * 4;
      rawRgba[idx] = 0;
      rawRgba[idx + 1] = 0;
      rawRgba[idx + 2] = 0;
      rawRgba[idx + 3] = inBbox ? 0 : 255; // Alpha 0 = edit, Alpha 255 = keep
    }
  }

  return sharp(rawRgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

/**
 * Applies pixel-level alpha blending as a safety net.
 * - Unselected pixels (mask = 0): 100% original source image preserved untouched.
 * - Selected pixels (mask = 255): 100% newly inpainting content.
 * - Edge boundary: feathered 1.5px gaussian blur for smooth transition.
 */
async function applyMaskedComposite(
  sourceBytes: Uint8Array,
  generatedBytes: Uint8Array,
  maskBytes: Uint8Array | undefined,
  width: number,
  height: number,
  bbox: { x: number; y: number; width: number; height: number },
): Promise<Buffer> {
  const targetWidth = Math.max(1, Math.round(width));
  const targetHeight = Math.max(1, Math.round(height));

  // 1. Source image buffer
  const sourceBuffer = await sharp(Buffer.from(sourceBytes))
    .resize(targetWidth, targetHeight, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();

  // 2. Generated image buffer
  const genBuffer = await sharp(Buffer.from(generatedBytes))
    .resize(targetWidth, targetHeight, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();

  // 3. Prepare grayscale mask
  let maskSharp: sharp.Sharp;
  if (maskBytes && maskBytes.length > 0) {
    try {
      maskSharp = sharp(Buffer.from(maskBytes))
        .resize(targetWidth, targetHeight, { fit: "fill" })
        .grayscale();
    } catch {
      const rawBbox = buildBinaryMaskFromBbox(targetWidth, targetHeight, bbox);
      maskSharp = sharp(rawBbox, {
        raw: { width: targetWidth, height: targetHeight, channels: 1 },
      });
    }
  } else {
    const rawBbox = buildBinaryMaskFromBbox(targetWidth, targetHeight, bbox);
    maskSharp = sharp(rawBbox, {
      raw: { width: targetWidth, height: targetHeight, channels: 1 },
    });
  }

  // 4. Feather mask edges slightly for smooth border blending
  const featheredMask = await maskSharp
    .blur(1.5)
    .raw()
    .toBuffer();

  // 5. Pixel-level blend
  const totalPixels = targetWidth * targetHeight;
  const outputRaw = Buffer.alloc(totalPixels * 4);

  for (let i = 0; i < totalPixels; i++) {
    const maskVal = featheredMask[i] ?? 0;
    const alphaFactor = maskVal / 255;
    const invAlpha = 1 - alphaFactor;

    const sIdx = i * 3;
    const gIdx = i * 3;
    const oIdx = i * 4;

    const sR = sourceBuffer[sIdx] ?? 0;
    const sG = sourceBuffer[sIdx + 1] ?? 0;
    const sB = sourceBuffer[sIdx + 2] ?? 0;

    const gR = genBuffer[gIdx] ?? 0;
    const gG = genBuffer[gIdx + 1] ?? 0;
    const gB = genBuffer[gIdx + 2] ?? 0;

    outputRaw[oIdx] = Math.round(sR * invAlpha + gR * alphaFactor);
    outputRaw[oIdx + 1] = Math.round(sG * invAlpha + gG * alphaFactor);
    outputRaw[oIdx + 2] = Math.round(sB * invAlpha + gB * alphaFactor);
    outputRaw[oIdx + 3] = 255;
  }

  return sharp(outputRaw, {
    raw: { width: targetWidth, height: targetHeight, channels: 4 },
  })
    .png()
    .toBuffer();
}

function buildBinaryMaskFromBbox(
  width: number,
  height: number,
  bbox: { x: number; y: number; width: number; height: number },
): Buffer {
  const raw = Buffer.alloc(width * height);
  const x0 = Math.max(0, Math.round(bbox.x));
  const y0 = Math.max(0, Math.round(bbox.y));
  const x1 = Math.min(width, Math.round(bbox.x + bbox.width));
  const y1 = Math.min(height, Math.round(bbox.y + bbox.height));

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const i = py * width + px;
      raw[i] = px >= x0 && px < x1 && py >= y0 && py < y1 ? 255 : 0;
    }
  }

  return raw;
}
