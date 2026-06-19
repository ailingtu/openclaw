# Customer Docker Image

This image layers customer defaults on top of the OpenClaw gateway image:

- installs `@larksuite/cli` as `lark-cli`
- copies Lark/Feishu Agent Skills from `larksuite/cli` into `/opt/openclaw-customer/skills`
- installs Lingtu AI skills from `ailingtu/lingtu-skills` into `/opt/openclaw-customer/skills`
- seeds first-run workspace identity files
- sets `deepseek/deepseek-v4-pro` as the default model

Customer skills are loaded through `skills.load.extraDirs`; they are not mixed
into OpenClaw's built-in bundled skills.

## Build

```bash
docker build -f docker/customer/Dockerfile -t openclaw-lingtu:local .
```

Pin upstream inputs for reproducible customer releases:

```bash
docker build -f docker/customer/Dockerfile \
  --build-arg OPENCLAW_BASE_IMAGE=ghcr.io/openclaw/openclaw:2026.6.8 \
  --build-arg LARK_CLI_VERSION=1.0.56 \
  --build-arg LARK_CLI_REF=v1.0.56 \
  --build-arg LINGTU_SKILLS_REF=9f5fff1c1f8b5f7e0d372fb0f2afb8f690303d7d \
  -t registry.example.com/openclaw-lingtu:2026.6.15-lingtu.1 .
```

For production releases, pin `OPENCLAW_BASE_IMAGE`, `LARK_CLI_REF`, and
`LINGTU_SKILLS_REF` to immutable tags or commit SHAs. The Dockerfile defaults
are pinned to the currently verified customer inputs.

## Run

Create `.env` next to this compose file:

```dotenv
OPENCLAW_IMAGE=registry.example.com/openclaw-lingtu:2026.6.15-lingtu.1
OPENCLAW_GATEWAY_TOKEN=replace-with-random-token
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

Do not bake customer API keys into the image. Pass `LINGTU_API_KEY` through the
deploy environment, Docker secrets, or the host's `.env`.
