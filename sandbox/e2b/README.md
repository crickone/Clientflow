# Adonis E2B Studio Sandbox Template

This folder builds the isolated E2B Firecracker microVM template (`adonis-studio`) used by Adonis's `run_sandbox_task` tool.

## Activation (once you have an E2B API key)

1. Create an API key at https://e2b.dev/dashboard (free starter credits included).
2. Build and publish the `adonis-studio` template from this repo root:
   ```bash
   E2B_API_KEY="e2b_..." node sandbox/e2b/build-template.mjs
   ```
3. Run the live smoke test to verify Node, TypeScript, Python, FFmpeg, Playwright Chromium, HyperFrames, Remotion, and `/skills/`:
   ```bash
   E2B_API_KEY="e2b_..." node sandbox/e2b/smoke-test.mjs
   ```
4. Set the key on Railway (`clientflow` service):
   ```bash
   cd app && railway variables --set "E2B_API_KEY=e2b_..." --set "E2B_TEMPLATE_ID=adonis-studio"
   ```

Once `E2B_API_KEY` is set on Railway, Adonis automatically unlocks `list_sandbox_skills` and `run_sandbox_task` for studios where `adonis_sandbox` is enabled (on by default, controllable per studio in Admin and per agent under `/agents`).

## Updating skills later

After installing or updating any `skills.sh` skill locally, re-run step 2 — `build-template.mjs` automatically runs `sync-skills.mjs` to bundle the latest skills into `/skills/` and rebuild `adonis-studio`.
