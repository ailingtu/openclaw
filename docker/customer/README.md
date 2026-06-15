# Customer Docker Image

This image layers customer defaults on top of the OpenClaw gateway image:

- installs `@larksuite/cli` as `lark-cli`
- copies Lark/Feishu Agent Skills from `larksuite/cli`
- installs Lingtu AI skills from `ailingtu/lingtu-skills`
- seeds first-run workspace identity files
- sets `deepseek/deepseek-v4-flash` as the default model

## Build

```bash
docker build -f docker/customer/Dockerfile -t openclaw-lingtu:local .
```

Pin upstream inputs for reproducible customer releases:

```bash
docker build -f docker/customer/Dockerfile \
  --build-arg OPENCLAW_BASE_IMAGE=ghcr.io/openclaw/openclaw:2026.6.8 \
  --build-arg LARK_CLI_VERSION=1.0.53 \
  --build-arg LARK_CLI_REF=<commit-or-tag> \
  --build-arg LINGTU_SKILLS_REF=<commit-or-tag> \
  -t registry.example.com/openclaw-lingtu:2026.6.15-lingtu.1 .
```

## Run

Create `.env` next to this compose file:

```dotenv
OPENCLAW_IMAGE=registry.example.com/openclaw-lingtu:2026.6.15-lingtu.1
OPENCLAW_GATEWAY_TOKEN=replace-with-random-token
DEEPSEEK_API_KEY=replace-at-deploy-time
LINGTU_API_KEY=replace-at-deploy-time
```

Start the gateway:

```bash
docker compose -f docker/customer/compose.yml up -d openclaw-gateway
```

Run one-off CLI commands:

```bash
docker compose -f docker/customer/compose.yml run --rm openclaw-cli lark-cli auth status
docker compose -f docker/customer/compose.yml run --rm openclaw-cli openclaw skills list
```

## Publish

```bash
docker tag openclaw-lingtu:local registry.example.com/openclaw-lingtu:2026.6.15-lingtu.1
docker push registry.example.com/openclaw-lingtu:2026.6.15-lingtu.1
```

Do not bake customer API keys into the image. Pass `DEEPSEEK_API_KEY` and
`LINGTU_API_KEY` through the deploy environment, Docker secrets, or the host's
`.env`.
