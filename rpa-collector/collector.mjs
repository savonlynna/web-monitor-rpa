#!/usr/bin/env node
// OpenCLI RPA collector.
//   node collector.mjs [--config collector.config.json] [--dry-run] [--every 30m]
// Env: N8N_WEBHOOK_URL, RPA_WEBHOOK_SECRET, OPENCLI_BIN (optional), STATE_DIR (default ./state)
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { makeRunner } from "./lib/opencli.mjs";
import { collectOnce, validateConfig, parseEvery } from "./lib/collect.mjs";

const { values } = parseArgs({
  options: {
    config: { type: "string", default: "collector.config.json" },
    "dry-run": { type: "boolean", default: false },
    every: { type: "string" },
  },
});


const cfg = JSON.parse(readFileSync(resolve(values.config), "utf8"));
const problems = validateConfig(cfg);
if (problems.length) {
  console.error("Config problems:\n- " + problems.join("\n- "));
  process.exit(2);
}

const opts = {
  run: makeRunner({ timeoutMs: (cfg.timeout_seconds || 120) * 1000 }),
  stateDir: resolve(process.env.STATE_DIR || cfg.state_dir || "state"),
  webhookUrl: process.env.N8N_WEBHOOK_URL || cfg.webhook?.url,
  secret: process.env.RPA_WEBHOOK_SECRET,
  dryRun: values["dry-run"],
  log: (m) => console.log(new Date().toISOString(), m),
};

async function pass() {
  try {
    const r = await collectOnce(cfg, opts);
    if (opts.dryRun && r.events.length) console.log(JSON.stringify(r.events, null, 2));
    console.log(new Date().toISOString(), `done: ${r.events.length} changes, ${r.posted} posted, ${r.jobs.filter((j) => !j.ok).length} failed jobs`);
    return r.jobs.every((j) => j.ok);
  } catch (e) {
    console.error(new Date().toISOString(), "pass failed:", e.message);
    return false;
  }
}

if (values.every) {
  const ms = parseEvery(values.every);
  if (!ms) {
    console.error("--every takes minutes or hours, at least 5m, e.g. 30m or 2h");
    process.exit(2);
  }
  await pass();
  setInterval(pass, ms);
} else {
  process.exitCode = (await pass()) ? 0 : 1;
}
