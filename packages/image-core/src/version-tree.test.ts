import { describe, expect, it } from "vitest";
import { getVersionPath } from "./version-tree";

describe("getVersionPath", () => {
  it("keeps a branch's immutable ancestry in order", () => {
    expect(getVersionPath("v3b", [
      { id: "v1", parentVersionId: null },
      { id: "v2", parentVersionId: "v1" },
      { id: "v3", parentVersionId: "v2" },
      { id: "v3b", parentVersionId: "v2" },
    ])).toEqual(["v1", "v2", "v3b"]);
  });

  it("rejects malformed cyclic history", () => {
    expect(() => getVersionPath("v1", [
      { id: "v1", parentVersionId: "v2" },
      { id: "v2", parentVersionId: "v1" },
    ])).toThrow("cycle");
  });
});