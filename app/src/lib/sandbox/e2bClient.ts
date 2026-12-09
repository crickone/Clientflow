import "server-only";

import { CommandExitError, FileType, Sandbox } from "e2b";

import { sandboxTemplateId } from "./access";
import type {
  SandboxCommandResult,
  SandboxCreateOptions,
  SandboxFactory,
  SandboxFileEntry,
  SandboxHandle,
} from "./types";

const DEFAULT_SANDBOX_TIMEOUT_MS = 10 * 60 * 1000;
const DEFAULT_COMMAND_TIMEOUT_MS = 120 * 1000;

/**
 * Production E2B SDK adapter.
 *
 * Security invariant: `E2B_API_KEY` is passed ONLY to the E2B control API to
 * create/control the microVM; it is NEVER injected into the sandbox environment
 * variables (`envs`). Zero secrets enter the microVM.
 */
export function createE2bSandboxFactory(): SandboxFactory {
  return async (opts?: SandboxCreateOptions): Promise<SandboxHandle> => {
    const apiKey = process.env.E2B_API_KEY?.trim();
    if (!apiKey) {
      throw new Error(
        "E2B_API_KEY is not configured. Add E2B_API_KEY in Railway environment variables to enable Adonis Sandbox Studio.",
      );
    }

    const template = opts?.template?.trim() || sandboxTemplateId();
    const timeoutMs = opts?.timeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS;

    const sbx = await Sandbox.create(template, {
      apiKey,
      timeoutMs,
    });

    const handle: SandboxHandle = {
      sandboxId: sbx.sandboxId,

      async runCommand(
        command: string,
        cmdOpts?: { cwd?: string; timeoutMs?: number },
      ): Promise<SandboxCommandResult> {
        try {
          const res = await sbx.commands.run(command, {
            cwd: cmdOpts?.cwd ?? "/workspace",
            timeoutMs: cmdOpts?.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS,
            envs: {
              PATH: "/usr/local/bin:/usr/bin:/bin",
              PLAYWRIGHT_BROWSERS_PATH: "/opt/pw-browsers",
              NODE_PATH: "/usr/local/lib/node_modules",
            },
          });
          return {
            exitCode: res.exitCode ?? 0,
            stdout: res.stdout ?? "",
            stderr: res.stderr ?? "",
          };
        } catch (err) {
          if (err instanceof CommandExitError) {
            return {
              exitCode: err.exitCode,
              stdout: err.stdout ?? "",
              stderr: err.stderr ?? err.message,
            };
          }
          throw err;
        }
      },

      async readFile(filePath: string): Promise<string> {
        return sbx.files.read(filePath, { format: "text" });
      },

      async readFileBytes(filePath: string): Promise<Uint8Array> {
        return sbx.files.read(filePath, { format: "bytes" });
      },

      async writeFile(filePath: string, content: string): Promise<void> {
        await sbx.files.write(filePath, content);
      },

      async writeFileBytes(filePath: string, data: Uint8Array): Promise<void> {
        await sbx.files.write(filePath, Buffer.from(data));
      },

      async listFiles(dirPath: string): Promise<SandboxFileEntry[]> {
        const entries = await sbx.files.list(dirPath);
        return entries.map((e) => ({
          name: e.name,
          path: e.path,
          type: e.type === FileType.DIR ? "dir" : "file",
          size: typeof e.size === "number" ? e.size : undefined,
        }));
      },

      async kill(): Promise<void> {
        await sbx.kill();
      },
    };

    return handle;
  };
}
