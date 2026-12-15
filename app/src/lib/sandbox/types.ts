import type { ToolArtifact } from "@/lib/agents/toolKit";

export interface SandboxCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface SandboxFileEntry {
  name: string;
  path: string;
  type: "file" | "dir";
  size?: number;
}

/**
 * Minimal, provider-agnostic microVM contract.
 * `e2bClient.ts` implements this against the live E2B SDK; unit tests provide
 * an in-memory fake so runner/staging/export logic runs without network calls.
 */
export interface SandboxHandle {
  readonly sandboxId: string;
  runCommand(
    command: string,
    opts?: { cwd?: string; timeoutMs?: number },
  ): Promise<SandboxCommandResult>;
  readFile(filePath: string): Promise<string>;
  readFileBytes(filePath: string): Promise<Uint8Array>;
  writeFile(filePath: string, content: string): Promise<void>;
  writeFileBytes(filePath: string, data: Uint8Array): Promise<void>;
  listFiles(dirPath: string): Promise<SandboxFileEntry[]>;
  kill(): Promise<void>;
}

export interface SandboxCreateOptions {
  template?: string;
  timeoutMs?: number;
}

export type SandboxFactory = (opts?: SandboxCreateOptions) => Promise<SandboxHandle>;

export interface SandboxTaskInput {
  tenantId: number;
  userId?: number;
  agentKey?: string;
  model: string;
  title: string;
  goal: string;
  skills?: string[];
  libraryAssetIds?: number[];
  /** Optional Media Library folder or category name (e.g. "Infrared", "B-roll / HBOT") to auto-stage up to 12 clips. */
  sourceFolder?: string;
  /** Optional explicit Media Library filenames to stage into /workspace/input/. */
  libraryFilenames?: string[];
  projectId?: number;
  saveToLibrary?: boolean;
  libraryFolder?: string;
}

export interface StagedFileRecord {
  sandboxPath: string;
  originalName: string;
  label?: string | null;
  source: "brand" | "library" | "project";
  mimeType?: string;
  sizeBytes: number;
  libraryAssetId?: number;
}

export interface SandboxExportedFile {
  sandboxPath: string;
  filename: string;
  label: string;
  mimeType: string;
  sizeBytes: number;
  artifact: ToolArtifact;
  libraryAssetId: number | null;
  libraryFolderName: string | null;
}

export interface SandboxTaskOutcome {
  ok: boolean;
  sandboxId: string | null;
  summary: string;
  turnsUsed: number;
  stagedFiles: StagedFileRecord[];
  exportedFiles: SandboxExportedFile[];
  artifacts: ToolArtifact[];
  error?: string;
}
