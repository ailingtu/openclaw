ARG OPENCLAW_BASE_IMAGE=ghcr.io/openclaw/openclaw:latest
FROM ${OPENCLAW_BASE_IMAGE}

USER root

ARG LARK_CLI_VERSION=1.0.53
ARG LARK_CLI_REF=main
ARG LINGTU_SKILLS_REF=main

RUN npm install -g "@larksuite/cli@${LARK_CLI_VERSION}" \
  && lark-cli --version

RUN git clone --depth 1 --branch "${LARK_CLI_REF}" https://github.com/larksuite/cli.git /tmp/larksuite-cli \
  && cp -R /tmp/larksuite-cli/skills/. /app/skills/ \
  && rm -rf /tmp/larksuite-cli

RUN git clone --depth 1 --branch "${LINGTU_SKILLS_REF}" https://github.com/ailingtu/lingtu-skills.git /tmp/lingtu-skills \
  && CODEX_SKILLS_DIR=/app/skills /tmp/lingtu-skills/install.sh codex all \
  && rm -rf /tmp/lingtu-skills

COPY docker/customer/entrypoint.sh /usr/local/bin/openclaw-lingtu-entrypoint
COPY docker/customer/seed/workspace/ /opt/openclaw-lingtu/workspace/

RUN chmod 755 /usr/local/bin/openclaw-lingtu-entrypoint \
  && chown -R node:node /app/skills /opt/openclaw-lingtu

USER node

ENTRYPOINT ["tini", "-s", "--", "openclaw-lingtu-entrypoint"]
CMD ["node", "dist/index.js", "gateway", "--bind", "lan", "--port", "18789"]
