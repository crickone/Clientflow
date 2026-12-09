/**
 * Canonical names of the E2B sandbox tools. Kept pure (zero runtime imports)
 * so chatAgent.ts, tests, and tool definitions can share them without cycles.
 */

export const SANDBOX_TOOL_NAMES = [
  "list_sandbox_skills",
  "run_sandbox_task",
] as const;

export type SandboxToolName = (typeof SANDBOX_TOOL_NAMES)[number];

export const SANDBOX_TOOL_SET: ReadonlySet<string> = new Set(SANDBOX_TOOL_NAMES);
