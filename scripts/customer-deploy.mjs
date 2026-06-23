#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

const defaultConfigPath = "deploy/customers.local.json";
const userCandidates = ["admin", "ubuntu", "ec2-user", "debian", "root"];

const usage = `Usage:
  pnpm customer:check <customer-key> [--config <path>]
  pnpm customer:deploy <customer-key> [--apply] [--skip-pull] [--config <path>]

Examples:
  pnpm customer:check haymaker
  pnpm customer:deploy haymaker
  pnpm customer:deploy haymaker --apply
`;

const rawArgs = process.argv.slice(2);
const command = rawArgs[0];
const args = rawArgs.slice(1);

if (rawArgs.includes("--help") || rawArgs.includes("-h")) {
  console.log(usage);
  process.exit(0);
}

if (command !== "check" && command !== "deploy") {
  fail("First argument must be check or deploy.");
}

const customerKey = args.find((arg) => !arg.startsWith("--"));
if (!customerKey) {
  fail("Missing customer key.");
}

const apply = args.includes("--apply");
const skipPull = args.includes("--skip-pull");
const configArgIndex = args.indexOf("--config");
const configPath = configArgIndex === -1 ? defaultConfigPath : args[configArgIndex + 1];
if (configArgIndex !== -1 && !configPath) {
  fail("Missing value after --config.");
}

const customer = loadCustomer(configPath, customerKey);
const plan = buildPlan(customerKey, customer);

printPlan(plan);

if (command === "check") {
  const ok = runCheck(plan);
  process.exit(ok ? 0 : 1);
}

printDeployPreview(plan, skipPull);
if (!apply) {
  console.log("");
  console.log("Dry run only. Re-run with --apply to deploy.");
  process.exit(0);
}

const result = runRemote(plan, renderDeployScript(plan, skipPull), {
  inherit: true,
});
process.exit(result.status ?? 1);

function loadCustomer(path, key) {
  const inventoryPath = resolve(path);
  if (!existsSync(inventoryPath)) {
    fail(
      `Missing ${path}. Copy deploy/customers.example.json to ${path} and fill in real customer values.`,
    );
  }

  let inventory;
  try {
    inventory = JSON.parse(readFileSync(inventoryPath, "utf8"));
  } catch (error) {
    fail(`Could not parse ${path}: ${error.message}`);
  }

  const customer = inventory.customers?.[key];
  if (!customer) {
    const known = Object.keys(inventory.customers ?? {});
    fail(
      `Customer "${key}" not found in ${path}. Known customers: ${
        known.length ? known.join(", ") : "(none)"
      }`,
    );
  }
  return customer;
}

function buildPlan(key, customer) {
  const host = requiredString(customer.host, "host");
  const sshKeyConfig = requiredString(customer.sshKey, "sshKey");
  const sshKey = expandHome(sshKeyConfig);
  if (!existsSync(sshKey)) {
    fail(`SSH key not found: ${sshKeyConfig}`);
  }

  const image = requiredString(customer.image, "image");
  const remoteAppDir = customer.remoteAppDir ?? "/opt/openclaw";
  const stateDir = customer.stateDir ?? `${remoteAppDir}/state`;
  const hostPort = customer.hostPort ?? 18789;
  const containerName = customer.containerName ?? `${key}-openclaw-gateway`;
  const sshUser = customer.sshUser ?? "admin";
  const gatewayAuthMode = customer.gatewayAuthMode ?? "password";
  assertSafeNumber(hostPort, "hostPort");
  const extraEnv = normalizeExtraEnv(customer.env);
  const configSet = normalizeConfigSet(customer.configSet);

  const domain = customer.domain;
  const allowedOrigins =
    Array.isArray(customer.allowedOrigins) && customer.allowedOrigins.length
      ? customer.allowedOrigins
      : domain
        ? [`http://${domain}`, `https://${domain}`]
        : [];

  return {
    key,
    name: customer.name ?? key,
    host,
    domain,
    sshUser,
    sshKey,
    sshKeyConfig,
    image,
    remoteAppDir,
    stateDir,
    hostPort,
    containerName,
    nginxNetwork: customer.nginxNetwork,
    gatewayAuthMode,
    gatewayPassword: customer.gatewayPassword,
    gatewayToken: customer.gatewayToken,
    extraEnv,
    configSet,
    allowedOrigins,
  };
}

function printPlan(plan) {
  console.log(`Customer: ${plan.name}`);
  console.log(`Host: ${plan.sshUser}@${plan.host}`);
  if (plan.domain) {
    console.log(`Domain: ${plan.domain}`);
  }
  console.log(`Image: ${plan.image}`);
  console.log(`Container: ${plan.containerName}`);
  console.log(`Remote app dir: ${plan.remoteAppDir}`);
  console.log(`State dir: ${plan.stateDir}`);
  console.log(`Host port: ${plan.hostPort}`);
  console.log(`Auth mode: ${plan.gatewayAuthMode}`);
  const extraEnvNames = Object.keys(plan.extraEnv);
  if (extraEnvNames.length) {
    console.log(`Extra env: ${extraEnvNames.join(", ")}`);
  }
  if (plan.configSet.length) {
    console.log(`Config set: ${plan.configSet.map((entry) => entry.path).join(", ")}`);
  }
  if (plan.nginxNetwork) {
    console.log(`Nginx network: ${plan.nginxNetwork}`);
  }
}

function printDeployPreview(plan, skipPull) {
  console.log("");
  console.log("Deploy steps:");
  console.log("- verify SSH, sudo, Docker, and selected host port");
  console.log("- create remote app/state directories");
  console.log("- chown state directory to container user 1000:1000");
  console.log("- write /opt/openclaw/gateway.env with redacted auth");
  if (Object.keys(plan.extraEnv).length) {
    console.log("- write configured customer env vars to gateway.env");
  }
  if (skipPull) {
    console.log("- skip docker pull (--skip-pull)");
  } else {
    console.log("- docker pull image");
  }
  console.log("- remove and recreate the gateway container");
  if (plan.nginxNetwork) {
    console.log("- attach container to the configured Nginx Docker network");
  }
  if (plan.allowedOrigins.length) {
    console.log("- set gateway.controlUi.allowedOrigins");
  }
  for (const entry of plan.configSet) {
    console.log(`- set ${entry.path}`);
  }
}

function runCheck(plan) {
  console.log("");
  console.log("Checks:");
  let ok = true;

  ok = printCheck("local SSH key exists", existsSync(plan.sshKey)) && ok;
  ok = printCheck("local SSH key permissions", checkKeyPermissions(plan.sshKey)) && ok;

  const detectedUser = detectSshUser(plan);
  ok = printCheck("SSH login", Boolean(detectedUser), detectedUser ?? "failed") && ok;
  if (!detectedUser) {
    return false;
  }
  if (detectedUser !== plan.sshUser) {
    console.log(
      `  note: configured sshUser is ${plan.sshUser}; detected working user is ${detectedUser}`,
    );
  }

  const checkedPlan = { ...plan, sshUser: detectedUser };
  const remoteScript = [
    "set -e",
    "echo user=$(id -un)",
    "echo uname=$(uname -s)",
    "if sudo -n true >/dev/null 2>&1; then echo sudo=ok; else echo sudo=missing; fi",
    "if command -v docker >/dev/null 2>&1; then echo docker=$(command -v docker); else echo docker=missing; fi",
    "if sudo -n docker version >/dev/null 2>&1; then echo dockerAccess=ok; else echo dockerAccess=missing; fi",
    `if sudo ss -ltn 'sport = :${checkedPlan.hostPort}' | tail -n +2 | grep -q .; then echo port=busy; else echo port=free; fi`,
    `if sudo docker ps -a --format '{{.Names}}' | grep -Fx ${shellQuote(checkedPlan.containerName)} >/dev/null 2>&1; then echo container=exists; else echo container=missing; fi`,
    checkedPlan.nginxNetwork
      ? `if sudo docker network inspect ${shellQuote(checkedPlan.nginxNetwork)} >/dev/null 2>&1; then echo nginxNetwork=ok; else echo nginxNetwork=missing; fi`
      : "echo nginxNetwork=not-configured",
  ].join("\n");

  const result = runRemote(checkedPlan, remoteScript, { capture: true });
  const output = result.stdout.trim();
  if (output) {
    console.log(output);
  }
  ok = printCheck("remote check command", result.status === 0) && ok;
  ok = printCheck("sudo", output.includes("sudo=ok")) && ok;
  ok = printCheck("docker installed", output.includes("docker=/")) && ok;
  ok = printCheck("docker access", output.includes("dockerAccess=ok")) && ok;
  ok =
    printCheck(
      `host port ${checkedPlan.hostPort}`,
      output.includes("port=free") || output.includes("container=exists"),
      output.includes("port=busy") ? "busy" : undefined,
    ) && ok;
  if (checkedPlan.nginxNetwork) {
    ok = printCheck("nginx network", output.includes("nginxNetwork=ok")) && ok;
  }

  if (plan.gatewayAuthMode === "password") {
    ok =
      printCheck(
        "gateway password configured",
        isUsableSecret(plan.gatewayPassword),
        isUsableSecret(plan.gatewayPassword)
          ? undefined
          : "set a real gatewayPassword in ignored deploy/customers.local.json",
      ) && ok;
  }
  if (plan.gatewayAuthMode === "token") {
    ok =
      printCheck(
        "gateway token configured",
        isUsableSecret(plan.gatewayToken),
        isUsableSecret(plan.gatewayToken)
          ? undefined
          : "set a real gatewayToken in ignored deploy/customers.local.json",
      ) && ok;
  }
  for (const [name, value] of Object.entries(plan.extraEnv)) {
    ok = printCheck(`env ${name} configured`, isUsableSecret(value)) && ok;
  }

  return ok;
}

function detectSshUser(plan) {
  const candidates = unique([plan.sshUser, ...userCandidates]);
  for (const user of candidates) {
    const result = spawnSync(
      "ssh",
      [
        "-i",
        plan.sshKey,
        "-o",
        "BatchMode=yes",
        "-o",
        "IdentitiesOnly=yes",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-o",
        "ConnectTimeout=8",
        `${user}@${plan.host}`,
        "id -un",
      ],
      { encoding: "utf8" },
    );
    if (result.status === 0) {
      return user;
    }
  }
  return null;
}

function renderDeployScript(plan, skipPull) {
  const envLines = [];
  if (plan.gatewayAuthMode === "password") {
    assertUsableSecret(
      plan.gatewayPassword,
      "gatewayAuthMode=password requires a real gatewayPassword in the local customer config.",
    );
    envLines.push(`OPENCLAW_GATEWAY_PASSWORD=${plan.gatewayPassword}`);
  } else if (plan.gatewayAuthMode === "token") {
    assertUsableSecret(
      plan.gatewayToken,
      "gatewayAuthMode=token requires a real gatewayToken in the local customer config.",
    );
    envLines.push(`OPENCLAW_GATEWAY_TOKEN=${plan.gatewayToken}`);
  } else {
    fail(`Unsupported gatewayAuthMode: ${plan.gatewayAuthMode}`);
  }
  envLines.push("OPENCLAW_GATEWAY_BIND=lan");
  for (const [name, value] of Object.entries(plan.extraEnv)) {
    envLines.push(`${name}=${value}`);
  }

  const authConfigCommands =
    plan.gatewayAuthMode === "password"
      ? [
          "node dist/index.js config set gateway.auth.mode password",
          "node dist/index.js config unset gateway.auth.token >/dev/null 2>&1 || true",
        ]
      : [
          "node dist/index.js config set gateway.auth.mode token",
          "node dist/index.js config unset gateway.auth.password >/dev/null 2>&1 || true",
        ];

  const allowedOriginsJson = JSON.stringify(plan.allowedOrigins);
  const dockerRun = [
    "sudo docker run -d",
    `--name ${shellQuote(plan.containerName)}`,
    "--restart unless-stopped",
    `-p ${plan.hostPort}:18789`,
    `--env-file ${shellQuote(`${plan.remoteAppDir}/gateway.env`)}`,
    `-v ${shellQuote(`${plan.stateDir}:/home/node/.openclaw`)}`,
    plan.nginxNetwork ? `--network ${shellQuote(plan.nginxNetwork)}` : "",
    shellQuote(plan.image),
    "node dist/index.js gateway --allow-unconfigured --bind lan --port 18789",
  ]
    .filter(Boolean)
    .join(" ");

  return [
    "set -euo pipefail",
    "if ! sudo -n true >/dev/null 2>&1; then echo 'sudo without password is required' >&2; exit 1; fi",
    "if ! command -v docker >/dev/null 2>&1; then echo 'docker is required' >&2; exit 1; fi",
    `sudo mkdir -p ${shellQuote(plan.remoteAppDir)} ${shellQuote(plan.stateDir)}`,
    `sudo chown -R 1000:1000 ${shellQuote(plan.stateDir)}`,
    `tmp_env=$(mktemp)`,
    ...envLines.map((line) => `printf '%s\\n' ${shellQuote(line)} >> "$tmp_env"`),
    `sudo install -m 600 -o root -g root "$tmp_env" ${shellQuote(`${plan.remoteAppDir}/gateway.env`)}`,
    `rm -f "$tmp_env"`,
    skipPull
      ? `echo "Skipping docker pull (--skip-pull)"`
      : `sudo docker pull ${shellQuote(plan.image)}`,
    `sudo docker stop ${shellQuote(plan.containerName)} >/dev/null 2>&1 || true`,
    `sudo docker rm ${shellQuote(plan.containerName)} >/dev/null 2>&1 || true`,
    dockerRun,
    "sleep 8",
    `sudo docker exec ${shellQuote(plan.containerName)} ${authConfigCommands.join(" && ")}`,
    plan.allowedOrigins.length
      ? `sudo docker exec ${shellQuote(plan.containerName)} node dist/index.js config set gateway.controlUi.allowedOrigins ${shellQuote(allowedOriginsJson)} --strict-json`
      : "",
    ...plan.configSet.map(
      (entry) =>
        `sudo docker exec ${shellQuote(plan.containerName)} node dist/index.js config set ${shellQuote(entry.path)} ${shellQuote(entry.json)} --strict-json`,
    ),
    `sudo docker restart ${shellQuote(plan.containerName)} >/dev/null`,
    "sleep 8",
    `curl --noproxy '*' -fsS http://127.0.0.1:${plan.hostPort}/healthz`,
  ]
    .filter(Boolean)
    .join("\n");
}

function runRemote(plan, script, options = {}) {
  const result = spawnSync(
    "ssh",
    [
      "-i",
      plan.sshKey,
      "-o",
      "BatchMode=yes",
      "-o",
      "IdentitiesOnly=yes",
      "-o",
      "StrictHostKeyChecking=accept-new",
      `${plan.sshUser}@${plan.host}`,
      "bash",
      "-s",
    ],
    {
      input: script,
      encoding: "utf8",
      stdio: options.inherit ? ["pipe", "inherit", "inherit"] : "pipe",
    },
  );

  if (options.capture) {
    return result;
  }
  return result;
}

function printCheck(label, pass, detail) {
  const status = pass ? "ok" : "fail";
  console.log(`[${status}] ${label}${detail ? ` (${detail})` : ""}`);
  return pass;
}

function checkKeyPermissions(path) {
  try {
    const mode = statSync(path).mode & 0o777;
    return (mode & 0o077) === 0;
  } catch {
    return false;
  }
}

function requiredString(value, field) {
  if (!isNonEmptyString(value)) {
    fail(`Customer "${customerKey}" is missing required field "${field}".`);
  }
  return value;
}

function fail(message) {
  console.error(message);
  console.error("");
  console.error(usage);
  process.exit(1);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function expandHome(path) {
  return path === "~" || path.startsWith("~/") ? path.replace("~", homedir()) : path;
}

function assertSafeNumber(value, field) {
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    fail(`Customer "${customerKey}" has invalid "${field}": ${value}`);
  }
}

function normalizeExtraEnv(value) {
  if (value === undefined) {
    return {};
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail("Customer env must be an object of environment variable names to string values.");
  }

  const normalized = {};
  for (const [name, rawValue] of Object.entries(value)) {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(name)) {
      fail(`Invalid env var name: ${name}`);
    }
    if (
      name === "OPENCLAW_GATEWAY_PASSWORD" ||
      name === "OPENCLAW_GATEWAY_TOKEN" ||
      name === "OPENCLAW_GATEWAY_BIND"
    ) {
      fail(`Use gatewayAuthMode/gatewayPassword/gatewayToken for ${name}, not env.`);
    }
    if (!isNonEmptyString(rawValue)) {
      fail(`Env var ${name} must be a non-empty string.`);
    }
    if (isPlaceholderSecret(rawValue)) {
      fail(
        `Env var ${name} still looks like a placeholder. Set the real value in deploy/customers.local.json.`,
      );
    }
    normalized[name] = rawValue;
  }
  return normalized;
}

function normalizeConfigSet(value) {
  if (value === undefined) {
    return [];
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail("Customer configSet must be an object of config paths to JSON values.");
  }

  const entries = [];
  for (const [path, jsonValue] of Object.entries(value)) {
    if (!/^[a-zA-Z][a-zA-Z0-9._-]*$/.test(path)) {
      fail(`Invalid configSet path: ${path}`);
    }
    if (jsonValue === undefined) {
      fail(`configSet ${path} value is undefined.`);
    }
    if (typeof jsonValue === "string" && isPlaceholderSecret(jsonValue)) {
      fail(
        `configSet ${path} still looks like a placeholder. Set the real value in deploy/customers.local.json.`,
      );
    }
    entries.push({ path, json: JSON.stringify(jsonValue) });
  }
  return entries;
}

function assertUsableSecret(value, message) {
  if (!isUsableSecret(value)) {
    fail(message);
  }
}

function isUsableSecret(value) {
  return isNonEmptyString(value) && !isPlaceholderSecret(value);
}

function isPlaceholderSecret(value) {
  if (typeof value !== "string") {
    return false;
  }
  const normalized = value.trim().toLowerCase();
  return (
    (normalized.startsWith("<") && normalized.endsWith(">")) ||
    normalized.includes("todo") ||
    normalized.includes("change_me") ||
    normalized.includes("changeme") ||
    normalized.includes("placeholder") ||
    normalized.includes("store only") ||
    normalized.includes("your key") ||
    normalized.includes("your_api_key") ||
    normalized.includes("填你的")
  );
}

function shellQuote(value) {
  return "'" + String(value).replaceAll("'", "'\\''") + "'";
}

function unique(values) {
  return Array.from(new Set(values.filter(Boolean)));
}
