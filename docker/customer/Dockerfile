ARG OPENCLAW_BASE_IMAGE=ghcr.io/openclaw/openclaw:latest
FROM ${OPENCLAW_BASE_IMAGE}

USER root

ARG LARK_CLI_VERSION=1.0.56
ARG LARK_CLI_REF=v1.0.56
ARG LINGTU_SKILLS_REF=9f5fff1c1f8b5f7e0d372fb0f2afb8f690303d7d
ARG CUSTOMER_SKILLS_DIR=/opt/openclaw-customer/skills

RUN npm install -g "@larksuite/cli@${LARK_CLI_VERSION}" \
  && lark-cli --version

RUN mkdir -p "${CUSTOMER_SKILLS_DIR}/lark" "${CUSTOMER_SKILLS_DIR}/lingtu" \
  && git clone --depth 1 --branch "${LARK_CLI_REF}" https://github.com/larksuite/cli.git /tmp/larksuite-cli \
  && cp -R /tmp/larksuite-cli/skills/. "${CUSTOMER_SKILLS_DIR}/lark/" \
  && rm -rf /tmp/larksuite-cli

RUN git clone --depth 1 --branch "${LINGTU_SKILLS_REF}" https://github.com/ailingtu/lingtu-skills.git /tmp/lingtu-skills \
  && CODEX_SKILLS_DIR="${CUSTOMER_SKILLS_DIR}/lingtu" /tmp/lingtu-skills/install.sh codex all \
  && rm -rf /tmp/lingtu-skills

COPY docker/customer/entrypoint.sh /usr/local/bin/openclaw-lingtu-entrypoint
COPY docker/customer/seed/workspace/ /opt/openclaw-lingtu/workspace/

RUN chmod 755 /usr/local/bin/openclaw-lingtu-entrypoint \
  && chown -R node:node /opt/openclaw-customer /opt/openclaw-lingtu

USER node

ENTRYPOINT ["tini", "-s", "--", "openclaw-lingtu-entrypoint"]
CMD ["node", "dist/index.js", "gateway", "--bind", "lan", "--port", "18789"]
