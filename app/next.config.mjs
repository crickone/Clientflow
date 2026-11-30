import path from "node:path";
import { fileURLToPath } from "node:url";

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Emit a self-contained server bundle for the Docker runtime image
  // (.next/standalone). Native deps (better-sqlite3, ffmpeg-static) stay
  // external — see serverComponentsExternalPackages below.
  output: "standalone",
  // The repo holds two apps with their own lockfiles; pin tracing to this one so the
  // standalone server always lands at .next/standalone/server.js (the Dockerfile's CMD).
  outputFileTracingRoot: path.dirname(fileURLToPath(import.meta.url)),
  images: { unoptimized: true },
  async headers() {
    // Conservative, high-value headers applied everywhere. SAMEORIGIN (not DENY)
    // keeps our own iframes working (client-app preview, Studio preview);
    // nosniff stops MIME-confusion on served uploads.
    //
    // CSP (Batch 2b): a DELIBERATELY PARTIAL policy — only the directives that
    // are safe for BOTH the admin app (3k+ inline styles, Next's inline
    // bootstrap scripts, Framer Motion) AND the public CMS sites (first-party
    // GSAP/Lenis). object-src 'none' kills flash/embed XSS; base-uri 'self'
    // blocks <base> injection; frame-ancestors 'self' is the modern clickjacking
    // guard (mirrors X-Frame-Options). We intentionally do NOT set script-src /
    // style-src here: a real script-src CSP needs nonce-based inline handling
    // (would otherwise break Next's inline scripts + the inline styles + GSAP) —
    // that's a separate, larger follow-up gated on reducing inline usage (F5).
    const csp = "object-src 'none'; base-uri 'self'; frame-ancestors 'self'";
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-DNS-Prefetch-Control", value: "off" },
          // HSTS: force HTTPS for 1y incl. subdomains (app + custom client
          // domains are HTTPS-only on Railway). No `preload` — that's a registry
          // commitment we don't want to make implicitly.
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "Content-Security-Policy", value: csp },
        ],
      },
    ];
  },
  // Types are validated locally (tsc --noEmit + a full `next build`) before every
  // deploy. Skip the in-Docker type-check, which is redundant and has flaked
  // (OOM on Railway's builder) — keeping production builds reliable.
  typescript: { ignoreBuildErrors: true },
  // ESLint (Batch 7a, improvement-plan-2026-08.md Theme G1): app/.eslintrc.json
  // was added as a REPORTING gate — `npm run lint` / CI's non-blocking Lint
  // step — against an unaddressed pre-existing backlog (17 errors/6 warnings
  // at the time this was added). Next's build step runs its own internal
  // ESLint pass and FAILS the build on any error-level rule by default; without
  // this flag, simply adding a valid config would turn `next build` (and every
  // deploy) red overnight. Same rationale/pattern as `typescript.ignoreBuildErrors`
  // above — the real gate is the separate `next lint` step, not the build.
  // Revisit once the backlog is cleared (see the Lint step's comment in
  // .github/workflows/ci.yml).
  eslint: { ignoreDuringBuilds: true },
  // The middleware runs on every path, and Next buffers each request body for
  // it up to this size; past it the body is CUT SHORT (default 10 MB). Chat
  // attachments go up to 16 MB in one multipart upload
  // (api/messages/attachments, lib/attachments/outgoingModel.ts), so the
  // buffer is 20 MB to leave room for the multipart framing.
  // Server actions take 1 MB by default. The lead and member imports send the
  // whole CSV in one action call, JSON-encoded; the lead wizard refuses a
  // payload over 9 MB (lib/leadImport.ts MAX_IMPORT_PAYLOAD_BYTES), under this.
  experimental: { middlewareClientMaxBodySize: "20mb", serverActions: { bodySizeLimit: "10mb" } },
    // Next 15: instrumentation.ts is always on, so the old
    // experimental.instrumentationHook flag is gone.
    // better-sqlite3/sharp ship native bindings — keep them server-only.
    // sharp (Batch 5c, improvement-plan-2026-08.md Theme F4): downscales +
    // re-encodes uploaded raster images. Never import it from a client
    // component — see src/lib/image/processUpload.ts.
    // imapflow/nodemailer/mailparser (IMAP email connector): pure-JS but use
    // dynamic require()s that webpack can bundle at build time yet break at
    // runtime — keep them external so output-file-tracing copies the real
    // packages into .next/standalone/node_modules (see src/lib/imapEmail.ts).
    // satori/satori-html (Content Studio: renders AI-authored HTML designs to
    // PNG). Same reason as imapflow above, one step worse: satori's layout and
    // text-shaping engines are WASM loaded through dynamic requires, so webpack
    // bundles the JS and leaves the .wasm behind. External keeps
    // output-file-tracing copying the real packages.
    serverExternalPackages: [
      "better-sqlite3",
      "ffmpeg-static",
      "ffprobe-static",
      "sharp",
      "imapflow",
      "nodemailer",
      "mailparser",
      "satori",
      "satori-html",
    ],
    // Tracing follows `import` statements and does not see a .wasm binary
    // referenced by a runtime path join, so harfbuzzjs's shaping engine has to
    // be named explicitly or a designed slide throws on first render in
    // production -- the one failure that cannot be reproduced locally, because
    // dev serves straight out of node_modules.
    outputFileTracingIncludes: {
      "/api/content-studio/**": [
        "./node_modules/harfbuzzjs/*.wasm",
        "./node_modules/yoga-layout/**",
      ],
    },
};

export default nextConfig;
