import "dotenv/config";
import { deleteImage } from "../apps/web/lib/image-storage";
import { prisma } from "../apps/web/lib/prisma";

const DEBUG_CLIENT_REQUEST_IDS = [
  "54189936-1e22-4eef-aed9-504ea5d769df",
  "28f9160a-b1ff-4bc9-a9b8-730b236aab2a",
  "a12f9083-c0c9-4a19-9244-494855db1cd2",
  "eed3af57-f47c-42b0-bdae-a35646ace682",
  "d8389f21-865d-40ba-bfeb-b534801126a2",
  "bfed612d-1b7e-4b43-8e9b-e6c987b1c513",
  "7419c207-596e-45f9-8d1b-6e3f3133d730",
];

async function main() {
  const testProjects = await prisma.project.findMany({
    where: { name: { contains: "smoke test" } },
    select: { id: true },
  });
  const testProjectIds = testProjects.map((p) => p.id);

  const jobs = await prisma.editJob.findMany({
    where: {
      OR: [
        { clientRequestId: { in: DEBUG_CLIENT_REQUEST_IDS } },
        { projectId: { in: testProjectIds } },
      ],
    },
    select: { id: true, selectionId: true, sourceVersionId: true, versionId: true },
  });
  const selectionIds = jobs.flatMap((job) => job.selectionId ? [job.selectionId] : []);
  const versionIds = new Set(jobs.flatMap((job) => [job.sourceVersionId, job.versionId].filter((id): id is string => Boolean(id))));

  // Also include versions directly attached to test projects
  const directVersions = await prisma.imageVersion.findMany({
    where: { projectId: { in: testProjectIds } },
    select: { id: true }
  });
  directVersions.forEach(v => versionIds.add(v.id));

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
    await transaction.project.deleteMany({ where: { id: { in: testProjectIds } } });
  });
  await Promise.all(versions.map((version) => deleteImage(version.id)));

  console.log(`Removed ${jobs.length} debug jobs, ${selectionIds.length} selections, ${versions.length} image versions, and ${testProjectIds.length} test projects.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
