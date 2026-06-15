#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

const usage = `Usage:
  pnpm deploy:customer <customer-key> [--apply] [--config <path>]

Examples:
  pnpm deploy:customer zhang
  pnpm deploy:customer zhang --apply
  pnpm deploy:customer zhang --config deploy/customers.staging.json --apply
`;

const args = process.argv.slice(2);
const customerKey = args.find((arg) => !arg.startsWith("--"));
const apply = args.includes("--apply");
const configArgIndex = args.indexOf("--config");
const configPath = configArgIndex === -1 ? "deploy/customers.local.json" : args[configArgIndex + 1];

if (args.includes("--help") || args.includes("-h")) {
  console.log(usage);
  process.exit(0);
}

if (!customerKey) {
  console.log(usage);
  process.exit(1);
}

if (configArgIndex !== -1 && !configPath) {
  fail("Missing value after --config.");
}

const inventoryPath = resolve(configPath);
if (!existsSync(inventoryPath)) {
  fail(
    `Missing ${configPath}. Copy deploy/customers.example.json to ${configPath} and fill in real customer values.`,
  );
}

let inventory;
try {
  inventory = JSON.parse(readFileSync(inventoryPath, "utf8"));
} catch (error) {
  fail(`Could not parse ${configPath}: ${error.message}`);
}

const customer = inventory.customers?.[customerKey];
if (!customer) {
  const known = Object.keys(inventory.customers ?? {});
  fail(
    `Customer "${customerKey}" not found in ${configPath}. Known customers: ${
      known.length ? known.join(", ") : "(none)"
    }`,
  );
}

const requiredFields = ["host", "sshUser", "sshKey", "image"];
for (const field of requiredFields) {
  if (!isNonEmptyString(customer[field])) {
    fail(`Customer "${customerKey}" is missing required field "${field}".`);
  }
}

const sshKey = expandHome(customer.sshKey);
if (!existsSync(sshKey)) {
  fail(`SSH key not found: ${customer.sshKey}`);
}

const remoteAppDir = customer.remoteAppDir ?? "/opt/openclaw";
const stateDir = customer.stateDir ?? `${remoteAppDir}/state`;
const hostPort = customer.hostPort ?? 18789;
assertSafeNumber(hostPort, "hostPort");
for (const [field, value] of Object.entries({
  remoteAppDir,
  stateDir,
  image: customer.image,
})) {
  if (!isNonEmptyString(value)) {
    fail(`Customer "${customerKey}" has invalid "${field}".`);
  }
}

const destination = `${customer.sshUser}@${customer.host}`;
const containerName = customer.containerName ?? "openclaw-gateway";
const remoteCommands = [
  `mkdir -p ${shellQuote(remoteAppDir)} ${shellQuote(stateDir)}`,
  `docker pull ${shellQuote(customer.image)}`,
  `docker stop ${shellQuote(containerName)} >/dev/null 2>&1 || true`,
  `docker rm ${shellQuote(containerName)} >/dev/null 2>&1 || true`,
  [
    "docker run -d",
    `--name ${shellQuote(containerName)}`,
    "--restart unless-stopped",
    `-p ${hostPort}:18789`,
    "-e OPENCLAW_GATEWAY_BIND=lan",
    `-v ${shellQuote(`${stateDir}:/home/node/.openclaw`)}`,
    shellQuote(customer.image),
    "node dist/index.js gateway --bind lan --port 18789",
  ].join(" "),
  `curl -fsS http://127.0.0.1:${hostPort}/healthz`,
];
const remoteScript = remoteCommands.join("\n");

console.log(`Customer: ${customer.name ?? customerKey}`);
console.log(`Host: ${destination}`);
if (customer.domain) {
  console.log(`Domain: ${customer.domain}`);
}
console.log(`Image: ${customer.image}`);
console.log(`Remote app dir: ${remoteAppDir}`);
console.log(`State dir: ${stateDir}`);
console.log(`Host port: ${hostPort}`);
console.log("");
console.log("Remote commands:");
console.log(remoteScript);

if (!apply) {
  console.log("");
  console.log("Dry run only. Re-run with --apply to deploy.");
  process.exit(0);
}

const sshArgs = [
  "-i",
  sshKey,
  "-o",
  "IdentitiesOnly=yes",
  "-o",
  "StrictHostKeyChecking=accept-new",
  destination,
  "bash",
  "-lc",
  `set -euo pipefail\n${remoteScript}`,
];

const result = spawnSync("ssh", sshArgs, { stdio: "inherit" });
process.exit(result.status ?? 1);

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

function shellQuote(value) {
  return "'" + String(value).replaceAll("'", "'\\''") + "'";
}
