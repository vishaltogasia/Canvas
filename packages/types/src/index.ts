export type SelectionType = "OBJECT" | "REGION" | "BRUSH";
export type JobStatus = "QUEUED" | "PROCESSING" | "SUCCEEDED" | "FAILED" | "CANCELLED";

export interface GenerateRequest { projectId: string; prompt: string; aspectRatio: string; clientRequestId: string; }
export interface EditRequest { versionId: string; selectionId: string; prompt: string; preservationMode: "strict" | "balanced" | "creative"; clientRequestId: string; }
export interface ImageVersionSummary { id: string; projectId: string; parentVersionId: string | null; imageUrl: string; prompt: string | null; createdAt: string; }