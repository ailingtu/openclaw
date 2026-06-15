# Customer Docker Deployments

Use this runbook when one customer maps to one SSH key, one server IP, and one domain.

The recommended operator flow is:

```bash
pnpm deploy:customer zhang
pnpm deploy:customer zhang --apply
```

The first command prints the exact deployment plan. The second command connects to the customer host with SSH and applies it.

## Files

| File                            | Purpose                            | Commit it |
| ------------------------------- | ---------------------------------- | --------- |
| `deploy/customers.example.json` | Safe template with fake values     | Yes       |
| `deploy/customers.local.json`   | Real customer deployment inventory | No        |
| Customer `.pem` files           | SSH private keys                   | No        |

Create the local inventory from the template:

```bash
cp deploy/customers.example.json deploy/customers.local.json
```

Then edit `deploy/customers.local.json` with the real customer values.

## Customer Entry

Each customer entry uses a stable short key such as `zhang`.

```json
{
  "customers": {
    "zhang": {
      "name": "Customer Zhang",
      "host": "203.0.113.10",
      "domain": "zhang.example.com",
      "sshUser": "ubuntu",
      "sshKey": "~/.ssh/openclaw-customers/zhang.pem",
      "image": "ghcr.io/openclaw/openclaw:latest",
      "remoteAppDir": "/opt/openclaw",
      "hostPort": 18789,
      "stateDir": "/opt/openclaw/state"
    }
  }
}
```

Required fields:

- `host`: customer server IP or SSH hostname
- `sshUser`: Linux user for SSH
- `sshKey`: local path to that customer's `.pem`
- `image`: Docker image tag to deploy

Recommended fields:

- `domain`: customer DNS name
- `remoteAppDir`: remote directory for deployment metadata
- `hostPort`: host port published to the gateway
- `stateDir`: remote directory mounted as OpenClaw state

## Deploy A Customer

Preview first:

```bash
pnpm deploy:customer zhang
```

Apply after checking the host, domain, key path, image, and port:

```bash
pnpm deploy:customer zhang --apply
```

Use another inventory file when needed:

```bash
pnpm deploy:customer zhang --config deploy/customers.staging.json --apply
```

## DNS And HTTPS

Point the customer domain to the customer server before exposing it:

```text
zhang.example.com.  A  203.0.113.10
```

Terminate HTTPS with the server's reverse proxy, such as Caddy, Nginx, Traefik, or the customer's existing ingress. Proxy the public domain to the local gateway port:

```text
https://zhang.example.com -> http://127.0.0.1:18789
```

Keep certificate automation and firewall rules on the host or ingress layer. Do not bake customer domains, certificates, or SSH keys into the Docker image.

## Security Rules

- Never commit `deploy/customers.local.json`.
- Never commit `.pem` files.
- Keep one SSH key per customer.
- Use pinned image versions for customer upgrades when possible.
- Keep customer state on the host volume named by `stateDir`.
- Store provider/channel credentials through OpenClaw onboarding or the customer's secret-management process, not in the inventory.

## Verification

After deployment, check the container and health endpoint over SSH:

```bash
ssh -i ~/.ssh/openclaw-customers/zhang.pem ubuntu@203.0.113.10
docker ps --filter name=openclaw-gateway
curl -fsS http://127.0.0.1:18789/healthz
```

Then verify the public URL:

```bash
curl -fsS https://zhang.example.com/healthz
```
