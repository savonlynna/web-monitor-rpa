// One collection pass: run each job, compare with its last snapshot, post events.
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { join } from "node:path";
import { toItems, diffSnapshots } from "./snapshot.mjs";
import { postEvents } from "./notify.mjs";

const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,59}$/;

export function validateConfig(cfg) {
  const problems = [];
  if (!cfg || !Array.isArray(cfg.jobs) || !cfg.jobs.length) problems.push("jobs: add at least one job");
  const ids = new Set();
  for (const [i, j] of (cfg?.jobs || []).entries()) {
    if (!SAFE_ID.test(j.id || "")) problems.push(`jobs[${i}].id: lowercase letters, digits and dashes`);
    if (ids.has(j.id)) problems.push(`jobs[${i}].id: duplicate "${j.id}"`);
    ids.add(j.id);
    if (!Array.isArray(j.command) || !j.command.length || !j.command.every((a) => typeof a === "string")) {
      problems.push(`jobs[${i}].command: a list of strings, e.g. ["amazon", "product", "B0FJS72893"]`);
    }
  }
  return problems;
}

function readState(dir, id) {
  const f = join(dir, `${id}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
}

function writeState(dir, id, snapshot) {
  mkdirSync(dir, { recursive: true });
  const f = join(dir, `${id}.json`);
  writeFileSync(f + ".tmp", JSON.stringify(snapshot, null, 1));
  renameSync(f + ".tmp", f); // atomic replace: a crash never leaves half a snapshot
}

/**
 * @returns {Promise<{jobs: Array, events: Array, posted: number}>}
 */
export async function collectOnce(cfg, { run, stateDir, webhookUrl, secret, dryRun = false, fetchImpl, log = () => {} }) {
  const report = [];
  const all = [];
  for (const job of cfg.jobs) {
    const started = Date.now();
    try {
      const data = await run(job.command);
      const items = toItems(data, job.fields);
      const count = Object.keys(items).length;
      if (!count) throw new Error("no items in the adapter output (layout change, or not logged in?)");
      const prev = readState(stateDir, job.id);
      const events = diffSnapshots(prev?.items ?? null, items, { ...cfg.defaults, ...job.compare }).map((e) => ({
        job: job.id,
        label: job.label || job.id,
        ...e,
      }));
      all.push(...events);
      report.push({ job: job.id, ok: true, items: count, events: events.length, first_run: !prev, ms: Date.now() - started, items_now: items });
      log(`${job.id}: ${count} items, ${events.length} changes${prev ? "" : " (first run: baseline saved)"}`);
    } catch (e) {
      report.push({ job: job.id, ok: false, error: e.message, code: e.code, hint: e.hint, ms: Date.now() - started });
      log(`${job.id}: FAILED ${e.code ? `[${e.code}] ` : ""}${e.message}${e.hint ? ` (hint: ${e.hint})` : ""}`);
    }
  }
  let posted = 0;
  if (all.length && !dryRun) posted = await postEvents(webhookUrl, secret, all, { fetchImpl });
  // Save snapshots only after the events were delivered, so a failed post is retried next run.
  if (!dryRun) for (const r of report) if (r.ok) writeState(stateDir, r.job, { saved_at: new Date().toISOString(), items: r.items_now });
  for (const r of report) delete r.items_now;
  return { jobs: report, events: all, posted };
}

export function parseEvery(s) {
  const m = String(s || "").match(/^(\d+)(m|h)$/);
  if (!m) return null;
  const ms = Number(m[1]) * (m[2] === "h" ? 3_600_000 : 60_000);
  return ms >= 5 * 60_000 ? ms : null; // be polite to the sites: at most every 5 minutes
}
