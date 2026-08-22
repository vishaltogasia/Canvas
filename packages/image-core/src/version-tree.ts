export interface VersionNode {
  id: string;
  parentVersionId: string | null;
}

export function getVersionPath(versionId: string, versions: readonly VersionNode[]): string[] {
  const byId = new Map(versions.map((version) => [version.id, version]));
  const path: string[] = [];
  const visited = new Set<string>();
  let currentId: string | null = versionId;

  while (currentId) {
    if (visited.has(currentId)) throw new Error("Version tree contains a cycle");
    const current = byId.get(currentId);
    if (!current) throw new Error(`Version not found: ${currentId}`);
    visited.add(currentId);
    path.unshift(currentId);
    currentId = current.parentVersionId;
  }

  return path;
}