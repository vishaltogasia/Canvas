import "dotenv/config";
import { deleteImage } from "../apps/web/lib/image-storage";
import { prisma } from "../apps/web/lib/prisma";

const DEBUG_CLIENT_REQUEST_IDS = [
  "54189936-1e22-4eef-aed9-504ea5d769df",
  "28f9160a-b1ff-4bc9-a9b8-730b236aab2a",
  "a12f9083-c0c9-4a19-9244-494855db1cd2",
  "eed3af57-f47c-42b0-bdae-a35646ace682",
];

async function main() {
  const jobs = await prisma.editJob.findMany({
    where: { clientRequestId: { in: DEBUG_CLIENT_REQUEST_IDS } },
    select: { id: true, selectionId: true, sourceVersionId: true, versionId: true },
  });
  const selectionIds = jobs.flatMap((job) => job.selectionId ? [job.selectionId] : []);
  const versionIds = new Set(jobs.flatMap((job) => [job.sourceVersionId, job.versionId].filter((id): id is string => Boolean(id))));

  const versions = await prisma.imageVersion.findMany({
    where: { id: { in: [...versionIds] } },
    select: { id: true, parentVersionId: true },
  });
  const depth = new Map(versions.map((version) => [version.id, version.parentVersionId && versionIds.has(version.parentVersionId) ? 1 : 0]));

  await prisma.$transaction(async (transaction) => {
    await transaction.editJob.deleteMany({ where: { id: { in: jobs.map((job) => job.id) } } });
    await transaction.selection.deleteMany({ where: { id: { in: selectionIds } } });
    for (const version of [...versions].sort((left, right) => (depth.get(right.id) ?? 0) - (depth.get(left.id) ?? 0))) {
      await transaction.imageVersion.delete({ where: { id: version.id } });
    }
  });
  await Promise.all(versions.map((version) => deleteImage(version.id)));

  console.log(`Removed ${jobs.length} debug jobs, ${selectionIds.length} selections, and ${versions.length} image versions.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
