FROM node:20-slim

RUN apt-get update && apt-get install -y bash git curl python3 python3-pip && rm -rf /var/lib/apt/lists/*

RUN npm install -g @anthropic-ai/claude-code playwright

# Install Playwright Chromium and its system dependencies
RUN npx playwright install --with-deps chromium

RUN pip3 install --break-system-packages dbt-duckdb

RUN git clone --depth 1 https://github.com/dbt-labs/dbt-agent-skills.git /opt/dbt-agent-skills

RUN useradd -m -s /bin/bash claude
WORKDIR /workspace
RUN chown claude:claude /workspace

ENV CLAUDE_CODE_USE_VERTEX=1
ENV CLOUD_ML_REGION=global
ENV GOOGLE_APPLICATION_CREDENTIALS=/tmp/adc.json

RUN mkdir -p /home/claude/.claude/debug && chown -R claude:claude /home/claude/.claude

# Pre-populate Claude Code state to skip first-run onboarding prompts:
#   .claude.json       → theme picker + onboarding wizard + trust dialog (per-project)
#   settings.json      → bypass-permissions-mode confirmation dialog
RUN echo '{"hasCompletedOnboarding":true,"theme":"dark","bypassPermissionsModeAccepted":true,"projects":{"/workspace":{"hasTrustDialogAccepted":true}}}' \
        > /home/claude/.claude/.claude.json \
    && echo '{"skipDangerousModePermissionPrompt":true}' \
        > /home/claude/.claude/settings.json \
    && chown claude:claude /home/claude/.claude/.claude.json /home/claude/.claude/settings.json

USER claude

ENTRYPOINT ["claude", "--dangerously-skip-permissions"]
