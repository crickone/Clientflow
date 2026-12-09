# Adonis Studio Sandbox — E2B Firecracker microVM template (`adonis-studio`)
# Built with: E2B_API_KEY=... node sandbox/e2b/build-template.mjs

FROM node:22-bookworm

ENV DEBIAN_FRONTEND=noninteractive \
    PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers

# 1. Core system tools, FFmpeg, Python, and clean rendering fonts
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    git \
    curl \
    jq \
    ca-certificates \
    python3 \
    python3-pip \
    fonts-liberation \
    fonts-dejavu-core \
    fonts-noto-core \
    fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/*

# 2. System Python data, imaging, and PDF toolchain (works from any shell without venv activation)
RUN pip3 install --no-cache-dir --break-system-packages \
        pandas \
        pillow \
        matplotlib \
        pypdf \
        openpyxl \
        reportlab

# 3. Global Node/TypeScript, Playwright + Chromium, and HyperFrames CLI
RUN npm install -g typescript tsx playwright hyperframes \
    && npx playwright install chromium --with-deps \
    && chmod -R a+rX /opt/pw-browsers \
    && mkdir -p /root/.cache /home/user/.cache \
    && ln -sfn /opt/pw-browsers /root/.cache/ms-playwright \
    && ln -sfn /opt/pw-browsers /home/user/.cache/ms-playwright \
    && chmod -R a+rX /home/user/.cache

# 4. Pre-installed Remotion starter workspace (zero per-job npm install latency)
RUN mkdir -p /opt/templates/remotion \
    && cd /opt/templates/remotion \
    && printf '%s\n' \
      '{' \
      '  "name": "adonis-remotion-starter",' \
      '  "private": true,' \
      '  "type": "module",' \
      '  "dependencies": {' \
      '    "react": "^19.0.0",' \
      '    "react-dom": "^19.0.0",' \
      '    "remotion": "^4.0.0",' \
      '    "@remotion/cli": "^4.0.0",' \
      '    "@remotion/captions": "^4.0.0"' \
      '  }' \
      '}' > package.json \
    && npm install --no-audit --no-fund \
    && npx remotion browser ensure || true

# 5. Pre-installed HyperFrames starter directory
RUN mkdir -p /opt/templates/hyperframes/compositions /opt/templates/hyperframes/assets

# 6. Pre-baked skills.sh playbooks (populated by sandbox/e2b/sync-skills.mjs)
COPY ./skills /skills

# 7. Clean writable workspace directories
RUN mkdir -p /workspace/input /workspace/brand /workspace/work /workspace/out \
    && chmod -R 777 /workspace

WORKDIR /workspace
