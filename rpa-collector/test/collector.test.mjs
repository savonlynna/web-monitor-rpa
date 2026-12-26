import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { parseEnvelope, makeRunner, resolveOpenCli, OpenCliError } from "../lib/opencli.mjs";
import { toItems, diffSnapshots } from "../lib/snapshot.mjs";
import { sign, postEvents } from "../lib/notify.mjs";
import { collectOnce, validateConfig, parseEvery } from "../lib/collect.mjs";

// Shapes copied from OpenCLI's amazon adapters (clis/amazon/search.js normalizeSearchCandidate).
const row = (rank, asin, price, title = "Desk " + asin) => ({ rank, asin, title, product_url: `https://www.amazon.com/dp/${asin}`, price_text: `$${price}`, price_value: price, currency: "USD", rating_value: 4.5, review_count: 100 });

test("parseEnvelope returns data or throws OpenCLI's error code and hint", () => {
  assert.deepEqual(parseEnvelope('{"ok":true,"data":[1,2]}\n'), [1, 2]);
  assert.deepEqual(parseEnvelope('log line\n{"ok":true,"data":{"a":1}}'), { a: 1 });
  assert.throws(() => parseEnvelope('{"ok":false,"error":{"code":"AUTH_REQUIRED","message":"Log in to amazon.com","hint":"open Chrome"}}'),
    (e) => e instanceof OpenCliError && e.code === "AUTH_REQUIRED" && e.hint === "open Chrome");
  assert.throws(() => parseEnvelope("Segmentation fault"), (e) => e.code === "BAD_OUTPUT");
});

test("runner passes args without a shell and appends -f json", async () => {
  const calls = [];
  const exec = (file, args, opts, cb) => { calls.push({ file, args, opts }); cb(null, '{"ok":true,"data":[]}'); };
  const run = makeRunner({ resolve: () => ({ file: "/usr/bin/node", pre: ["/x/main.js"] }), exec });
  await run(["amazon", "search", "standing desk; rm -rf /"]);
  assert.deepEqual(calls[0].args, ["/x/main.js", "amazon", "search", "standing desk; rm -rf /", "-f", "json"]);
  assert.equal(calls[0].opts.shell, undefined);
  const failing = makeRunner({ resolve: () => ({ file: "x", pre: [] }), exec: (f, a, o, cb) => cb(Object.assign(new Error("exit 1"), { killed: true }), "") });
  await assert.rejects(failing(["a"]), (e) => e.code === "TIMEOUT");
  const envelopeOnError = makeRunner({ resolve: () => ({ file: "x", pre: [] }), exec: (f, a, o, cb) => cb(new Error("exit 3"), '{"ok":false,"error":{"code":"NO_BROWSER","message":"Chrome not connected"}}') });
  await assert.rejects(envelopeOnError(["a"]), (e) => e.code === "NO_BROWSER");
});

test("resolveOpenCli: OPENCLI_BIN, Windows shim lookup, and a clear error", () => {
  assert.deepEqual(resolveOpenCli({ env: { OPENCLI_BIN: "C:/o/main.js" } }).pre, ["C:/o/main.js"]);
  assert.deepEqual(resolveOpenCli({ env: { OPENCLI_BIN: "/usr/local/bin/opencli" } }), { file: "/usr/local/bin/opencli", pre: [] });
  assert.deepEqual(resolveOpenCli({ env: {}, platform: "linux" }), { file: "opencli", pre: [] });
  assert.throws(() => resolveOpenCli({ env: {}, platform: "win32", where: () => null }), (e) => e.code === "OPENCLI_MISSING");
});

test("toItems maps adapter rows, single objects and custom fields", () => {
  const items = toItems([row(1, "A1", 399.99), row(2, "B2", "249.00"), { title: "no id" }]);
  assert.deepEqual(Object.keys(items), ["A1", "B2"]);
  assert.equal(items.B2.price, 249);
  assert.equal(items.A1.rank, 1);
  const one = toItems({ asin: "Z9", title: "Product page", price_value: null });
  assert.equal(one.Z9.price, null);
  const custom = toItems({ items: [{ sku: "s1", name: "Kettle", offer: { amount: 30 }, stock: "true" }] }, { id: "sku", title: "name", price: "offer.amount", in_stock: "stock" });
  assert.deepEqual({ ...custom.s1, url: undefined }, { id: "s1", title: "Kettle", url: undefined, price: 30, currency: null, rank: null, in_stock: true });
});

test("diffSnapshots reports price, stock, rank and listing changes with thresholds", () => {
  const prev = toItems([row(1, "A1", 400), row(2, "B2", 250), row(3, "C3", 99), row(9, "D4", 50)]);
  const curr = toItems([row(1, "A1", 350), row(5, "B2", 252), row(4, "C3", 99), row(10, "E5", 120)]);
  prev.C3.in_stock = true; curr.C3.in_stock = false;
  const ev = diffSnapshots(prev, curr, { track: ["price", "in_stock", "rank"], minPricePct: 2, minRankMove: 3 });
  const by = (id, field) => ev.find((e) => e.item_id === id && e.field === field);
  assert.equal(by("A1", "price").pct_change, -12.5);
  assert.equal(by("B2", "price"), undefined, "0.8% move is under the 2% threshold");
  assert.deepEqual([by("B2", "rank").old, by("B2", "rank").new], [2, 5]);
  assert.equal(by("C3", "rank"), undefined, "a one-place move is noise");
  assert.deepEqual([by("C3", "in_stock").old, by("C3", "in_stock").new], [true, false]);
  assert.equal(by("E5", "listing").new, "listed at 120");
  assert.equal(by("D4", "listing").new, "gone");
  assert.deepEqual(diffSnapshots(null, curr), [], "first run is a baseline");
});

test("postEvents signs, batches and retries", async () => {
  const calls = [];
  let fail = 1;
  const fetchImpl = async (url, init) => {
    calls.push(init);
    if (fail-- > 0) throw new Error("ECONNREFUSED");
    return { ok: true, status: 200 };
  };
  const events = Array.from({ length: 30 }, (_, i) => ({ item_id: String(i) }));
  const sent = await postEvents("http://n8n/webhook/web-change", "s3cret", events, { fetchImpl, batch: 25 });
  assert.equal(sent, 30);
  assert.equal(calls.length, 3, "first batch retried once, then the second batch");
  const last = calls[2];
  assert.equal(JSON.parse(last.body).events.length, 5);
  const [, t] = last.headers["X-Svlynna-Signature"].match(/^t=(\d+),v1=[0-9a-f]{64}$/);
  assert.equal(last.headers["X-Svlynna-Signature"], sign(last.body, "s3cret", Number(t)));
  await assert.rejects(postEvents("", "s", events), /N8N_WEBHOOK_URL/);
  await assert.rejects(postEvents("http://x", "", events), /RPA_WEBHOOK_SECRET/);
});

test("collectOnce: baseline, then changes; failed post keeps the old snapshot; one bad job doesn't stop others", async () => {
  const dir = mkdtempSync(join(tmpdir(), "collector-"));
  try {
    const cfg = { defaults: { track: ["price"], minPricePct: 1 }, jobs: [
      { id: "desks", label: "Desks", command: ["amazon", "search", "desk"] },
      { id: "broken", command: ["amazon", "product", "X"] },
    ] };
    let prices = [400, 250];
    const run = async (cmd) => {
      if (cmd[1] === "product") throw Object.assign(new Error("Log in to amazon.com"), { code: "AUTH_REQUIRED" });
      return [row(1, "A1", prices[0]), row(2, "B2", prices[1])];
    };
    const posts = [];
    const fetchImpl = async (u, init) => { posts.push(JSON.parse(init.body)); return { ok: true }; };
    const base = { run, stateDir: dir, webhookUrl: "http://n8n/x", secret: "s", fetchImpl };

    const r1 = await collectOnce(cfg, base);
    assert.equal(r1.events.length, 0);
    assert.equal(r1.jobs[0].first_run, true);
    assert.equal(r1.jobs[1].ok, false);
    assert.equal(r1.jobs[1].code, "AUTH_REQUIRED");
    assert.ok(existsSync(join(dir, "desks.json")));

    prices = [360, 250];
    await assert.rejects(collectOnce(cfg, { ...base, fetchImpl: async () => ({ ok: false, status: 500 }) }));
    assert.equal(JSON.parse(readFileSync(join(dir, "desks.json"), "utf8")).items.A1.price, 400, "not advanced after a failed post");

    const r3 = await collectOnce(cfg, base);
    assert.equal(r3.posted, 1);
    assert.deepEqual(posts[0].events.map((e) => [e.job, e.label, e.item_id, e.field, e.old, e.new]), [["desks", "Desks", "A1", "price", 400, 360]]);
    assert.equal((await collectOnce(cfg, base)).events.length, 0, "no repeat once saved");

    prices = [300, 250];
    const dry = await collectOnce(cfg, { ...base, dryRun: true });
    assert.equal(dry.events.length, 1);
    assert.equal(dry.posted, 0);
    assert.equal(JSON.parse(readFileSync(join(dir, "desks.json"), "utf8")).items.A1.price, 360, "dry run saves nothing");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("config validation and schedule parsing", () => {
  assert.deepEqual(validateConfig(JSON.parse(readFileSync(new URL("../collector.config.example.json", import.meta.url), "utf8"))), []);
  const bad = validateConfig({ jobs: [{ id: "Bad ID", command: "amazon search" }, { id: "x", command: ["a"] }, { id: "x", command: ["a"] }] });
  assert.equal(bad.length, 3);
  assert.equal(parseEvery("30m"), 1_800_000);
  assert.equal(parseEvery("2h"), 7_200_000);
  assert.equal(parseEvery("1m"), null);
  assert.equal(parseEvery("soon"), null);
});

test("n8n workflow 01 accepts what the collector sends (same signature scheme)", async () => {
  const wf = JSON.parse(readFileSync(new URL("../../n8n-workflows/01-web-change-alert-router.json", import.meta.url), "utf8"));
  const code = wf.nodes.find((n) => n.name === "Authenticate & normalize").parameters.jsCode;
  let captured;
  await postEvents("http://n8n/x", "shared-secret", [{ job: "desks", label: "Desks", item_id: "A1", title: "Desk A1", url: "https://www.amazon.com/dp/A1", field: "price", old: 400, new: 360, pct_change: -10 }], {
    fetchImpl: async (u, init) => { captured = init; return { ok: true }; },
  });
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const headers = Object.fromEntries(Object.entries(captured.headers).map(([k, v]) => [k.toLowerCase(), v]));
  const fn = new AsyncFunction("$input", "$env", "require", code);
  const out = await fn.call({ helpers: { getBinaryDataBuffer: async () => Buffer.from(captured.body) } },
    { all: () => [{ json: { headers } }] }, { RPA_WEBHOOK_SECRET: "shared-secret" }, createRequire(import.meta.url));
  assert.equal(out.length, 1);
  assert.equal(out[0].json.source, "opencli:desks");
  assert.equal(out[0].json.added, "price: 360");
});
