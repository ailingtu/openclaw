# Customer Deployments

Use the customer CLI when one customer maps to one host, one SSH key, one domain, and one OpenClaw Gateway container.

## Local Inventory

Copy the safe template and put real customer values in the ignored local file:

```bash
cp deploy/customers.example.json deploy/customers.local.json
```

Do not commit `deploy/customers.local.json`, `.pem` files, gateway passwords, or gateway tokens.

Important fields:

- `host`: customer server IP or hostname.
- `sshUser`: SSH user. Common Linux images use `admin`, `ubuntu`, `ec2-user`, or `debian`.
- `sshKey`: local `.pem` path.
- `hostPort`: host port mapped to OpenClaw container port `18789`.
- `containerName`: stable customer container name.
- `nginxNetwork`: Docker network used by the existing Nginx reverse proxy, when applicable.
- `gatewayAuthMode`: `password` or `token`.
- `gatewayPassword` / `gatewayToken`: local-only secret used to create `/opt/openclaw/gateway.env`.
- `env`: customer-specific environment variables written to `/opt/openclaw/gateway.env`, such as `LINGTU_API_KEY`.
- `configSet`: optional map of config paths to JSON values applied via `openclaw config set --strict-json` after the container starts. Use this to pin runtime config that must outlive container recreation, such as `models.providers.deepseek.baseUrl` for the Lingtu relay.
- `allowedOrigins`: exact Control UI browser origins.

## Check

Run checks before deploying:

```bash
pnpm customer:check haymaker
```

The check verifies local key permissions, SSH login, sudo, Docker, Docker access, selected port state, configured Nginx network, and required gateway auth fields.

## Model And API Keys

Put customer-specific provider keys in `deploy/customers.local.json` under `env`:

```json
{
  "env": {
    "LINGTU_API_KEY": "real value here"
  }
}
```

The deploy command writes these values into `/opt/openclaw/gateway.env` on the customer host and recreates the container. Recreating the container is required because Docker does not reload `--env-file` changes on a plain restart.

After deploying, configure the customer Gateway models from inside the container. For DeepSeek, use provider id `deepseek` and model refs:

- `deepseek/deepseek-v4-pro`
- `deepseek/deepseek-v4-flash`

Keep actual keys only in ignored local files. The CLI rejects common placeholder values such as `<store only in deploy/customers.local.json>`, `TODO`, or `CHANGE_ME`.

## Deploy

Preview the deployment:

```bash
pnpm customer:deploy haymaker
```

Apply it:

```bash
pnpm customer:deploy haymaker --apply
```

The deploy command:

- creates the remote app and state directories
- fixes state ownership for the container `node` user
- writes `/opt/openclaw/gateway.env`
- writes configured customer `env` variables without printing secret values
- pulls the configured image
- recreates the container so env-file changes take effect
- sets `gateway.auth.mode`
- sets `gateway.controlUi.allowedOrigins`
- applies each `configSet` entry via `openclaw config set --strict-json`
- restarts the gateway and checks `/healthz`

## Common Fixes

- `Permission denied (publickey)`: the `.pem` does not match or the SSH user is wrong.
- `port is already allocated`: choose another `hostPort`.
- `Gateway auth is set to password, but no password is configured`: recreate the container after writing env-file changes.
- `origin not allowed`: add the exact browser origin to `allowedOrigins`.
- `device pairing required`: run `openclaw devices approve <requestId>` inside the gateway container.
