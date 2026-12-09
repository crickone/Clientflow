import path from "node:path";

/**
 * Pure POSIX path validation for the E2B microVM filesystem.
 *
 * Relative paths resolve against `/workspace`. Any path escaping the allowed
 * root prefixes (via `..` or pointing at `/etc`, `/proc`, `/root`, etc.)
 * throws an Error before ever touching the sandbox.
 */
export function normalizeSandboxPath(
  rawPath: string,
  allowedRoots: readonly string[] = ["/workspace"],
): string {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    throw new Error("Path is required.");
  }
  if (rawPath.includes("\0")) {
    throw new Error("Path contains invalid null byte.");
  }
  const trimmed = rawPath.trim();
  const base = trimmed.startsWith("/") ? trimmed : `/workspace/${trimmed}`;
  const normalized = path.posix.normalize(base);

  const ok = allowedRoots.some((root) => {
    const cleanRoot = path.posix.normalize(root).replace(/\/+$/, "");
    return normalized === cleanRoot || normalized.startsWith(`${cleanRoot}/`);
  });

  if (!ok) {
    throw new Error(
      `Path "${rawPath}" is outside allowed sandbox directories (${allowedRoots.join(", ")}).`,
    );
  }
  return normalized;
}

/** Produce a clean, filesystem-safe filename with no directory separators. */
export function sanitizeBasename(raw: string, fallback = "output.bin"): string {
  const base = path.posix.basename(raw.replace(/\\/g, "/")).trim();
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^\.+/, "").slice(0, 100);
  return cleaned || fallback;
}
