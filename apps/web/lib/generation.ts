import { prisma } from "./prisma";
import { deleteImage, loadImage, saveImage } from "./image-storage";
import { createImageProvider } from "@image-editor/ai-provider";

const provider = createImageProvider();

export async function processGenerationJob(jobId: string) {
  let versionId: string | null = null;
  try {
    const job = await prisma.editJob.findUnique({ where: { id: jobId } });
    if (!job) return;
    await prisma.editJob.update({
      where: { id: jobId },
      data: { status: "PROCESSING", startedAt: new Date() },
    });
    const isEditJob = !!(job.selectionId && job.sourceVersionId);
    const result = isEditJob
      ? await processEdit({
          prompt: job.prompt,
          sourceVersionId: job.sourceVersionId!,
          selectionId: job.selectionId,
        })
      : await provider.generate({
          prompt: job.prompt,
          aspectRatio: job.aspectRatio,
        });

    versionId = crypto.randomUUID();
    await saveImage(versionId, result.bytes);

    // Derive a human-readable provider label from the model name
    let providerLabel: string;
    if (result.model.startsWith("mock-")) providerLabel = "mock";
    else if (result.model.startsWith("pollinations-")) providerLabel = "pollinations";
    else if (result.model === "colab-sd-inpainting") providerLabel = "colab-sd";
    else if (result.model === "p-image-edit") providerLabel = "pollinations-edit";
    else providerLabel = "flux-fill";

    await prisma.$transaction([
      prisma.imageVersion.create({
        data: {
          id: versionId,
          projectId: job.projectId!,
          parentVersionId: job.sourceVersionId,
          rootVersionId: job.sourceVersionId ?? versionId,
          imageUrl: `/api/images/${versionId}`,
          thumbnailUrl: `/api/images/${versionId}`,
          previewUrl: `/api/images/${versionId}`,
          width: result.width,
          height: result.height,
          prompt: job.prompt,
          editPrompt: isEditJob ? job.prompt : null,
          provider: providerLabel,
          providerModel: result.model,
        },
      }),
      prisma.editJob.update({
        where: { id: jobId },
        data: { status: "SUCCEEDED", versionId, completedAt: new Date() },
      }),
    ]);
  } catch (error) {
    if (versionId) await deleteImage(versionId);
    const job = await prisma.editJob
      .findUnique({
        where: { id: jobId },
        select: { selectionId: true, sourceVersionId: true },
      })
      .catch(() => null);

    const errorMessage =
      job?.selectionId && job?.sourceVersionId
        ? `Inpainting failed: ${error instanceof Error ? error.message : "The selected region could not be edited."}`
        : `Image generation failed: ${error instanceof Error ? error.message : "Service error."}`;

    await prisma.editJob
      .update({
        where: { id: jobId },
        data: {
          status: "FAILED",
          errorCode: "PROVIDER_ERROR",
          errorMessage,
          completedAt: new Date(),
        },
      })
      .catch(() => undefined);
  }
}

async function processEdit(job: {
  prompt: string;
  sourceVersionId: string;
  selectionId: string | null;
}) {
  const source = await prisma.imageVersion.findUniqueOrThrow({
    where: { id: job.sourceVersionId },
    select: { width: true, height: true, prompt: true },
  });
  const selection = await prisma.selection.findUniqueOrThrow({
    where: { id: job.selectionId! },
    select: { bbox: true, metadata: true },
  });

  const bbox = JSON.parse(selection.bbox ?? "{}");
  const sourceBytes = await loadImage(job.sourceVersionId);

  let maskBytes: Uint8Array;
  if (selection.metadata) {
    try {
      const meta = JSON.parse(selection.metadata);
      if (meta.maskBase64) {
        let b64 = meta.maskBase64;
        if (b64.includes(",")) b64 = b64.split(",")[1];
        maskBytes = new Uint8Array(Buffer.from(b64, "base64"));
      } else {
        maskBytes = createMaskFromBbox(source.width, source.height, bbox);
      }
    } catch {
      maskBytes = createMaskFromBbox(source.width, source.height, bbox);
    }
  } else {
    maskBytes = createMaskFromBbox(source.width, source.height, bbox);
  }

  return provider.edit({
    prompt: job.prompt,
    originalPrompt: source.prompt,
    sourceBytes,
    maskBytes,
    width: source.width,
    height: source.height,
    bbox,
  });
}

function createMaskFromBbox(
  width: number,
  height: number,
  bbox: { x: number; y: number; width: number; height: number },
): Uint8Array {
  const buffer = Buffer.alloc(width * height * 4);
  const xStart = Math.max(0, Math.round(bbox.x));
  const yStart = Math.max(0, Math.round(bbox.y));
  const xEnd = Math.min(width, Math.round(bbox.x + bbox.width));
  const yEnd = Math.min(height, Math.round(bbox.y + bbox.height));

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const inRegion = x >= xStart && x < xEnd && y >= yStart && y < yEnd;
      buffer[index] = inRegion ? 255 : 0;
      buffer[index + 1] = inRegion ? 255 : 0;
      buffer[index + 2] = inRegion ? 255 : 0;
      buffer[index + 3] = 255;
    }
  }

  return new Uint8Array(buffer);
}