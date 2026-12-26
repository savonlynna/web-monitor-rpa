// Runs the JavaScript inside each workflow's Code nodes, taken straight from the
// exported JSON, against stubbed n8n globals ($input, $json, $env, $now, static data).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { DateTime } from "luxon";

const require = createRequire(import.meta.url);
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
const wf = (file) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
const codeOf = (file, name) => {
  const n = wf(file).nodes.find((x) => x.name === name);
  assert.ok(n, `${name} not in ${file}`);
  return n.parameters.jsCode;
};

async function run(code, { items = [], json, env = {}, raw = [], staticData = {}, refs = {} } = {}) {
  const ctx = { helpers: { getBinaryDataBuffer: async (i) => Buffer.from(raw[i], "utf8") } };
  const $input = { all: () => items.map((j) => ({ json: j })) };
  const $ = (name) => ({ item: { json: refs[name] ?? {} } });
  const fn = new AsyncFunction("$input", "$json", "$env", "require", "$", "$now", "$getWorkflowStaticData", code);
  return fn.call(ctx, $input, json, env, require, $, DateTime.now(), () => staticData);
}

const F1 = "01-web-change-alert-router.json";
const auth = codeOf(F1, "Authenticate & normalize");
const ENV = { CHANGEDETECTION_WEBHOOK_TOKEN: "tok_123", RPA_WEBHOOK_SECRET: "rpa_secret" };
const BODY = readFileSync(new URL("../changedetection-notification-body.jinja", import.meta.url), "utf8");

test("01 accepts changedetection.io with the token and parses the JSON body template", async () => {
  const message = JSON.stringify({ source: "changedetection", watch_uuid: "u1", title: "Acme Desk", url: "https://a.example/desk", tag: "acme", removed: "Price: $499", added: "Price: $449", llm_summary: "", diff_url: "https://cd/diff/u1" });
  const raw = JSON.stringify({ version: "1.0", title: "Change: Acme Desk", message, type: "info" });
  const out = await run(auth, { items: [{ headers: { "x-svlynna-token": "tok_123" } }], raw: [raw], env: ENV });
  assert.equal(out.length, 1);
  assert.deepEqual(
    { source: out[0].json.source, title: out[0].json.title, removed: out[0].json.removed, added: out[0].json.added },
    { source: "changedetection", title: "Acme Desk", removed: "Price: $499", added: "Price: $449" },
  );
  assert.ok(out[0].json.key.includes("u1"));
  assert.ok(BODY.includes("diff_added_clean"), "template and parser agree on field names");
});

test("01 falls back to plain text when a watch still uses the default template", async () => {
  const raw = JSON.stringify({ title: "Change: Pricing page", message: "Plans now start at $29" });
  const [c] = await run(auth, { items: [{ headers: { "x-svlynna-token": "tok_123" } }], raw: [raw], env: ENV });
  assert.equal(c.json.title, "Change: Pricing page");
  assert.equal(c.json.added, "Plans now start at $29");
});

test("01 rejects a wrong or missing token", async () => {
  const raw = JSON.stringify({ message: "{}" });
  await assert.rejects(run(auth, { items: [{ headers: { "x-svlynna-token": "nope" } }], raw: [raw], env: ENV }), /Unauthenticated/);
  await assert.rejects(run(auth, { items: [{ headers: {} }], raw: [raw], env: ENV }), /Unauthenticated/);
  await assert.rejects(run(auth, { items: [{ headers: { "x-svlynna-token": "" } }], raw: [raw], env: {} }), /Unauthenticated/);
});

const signed = (raw, t = Math.floor(Date.now() / 1000), secret = "rpa_secret") =>
  `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`;
const RPA = JSON.stringify({ events: [
  { job: "amazon-desks", label: "Amazon: standing desks", item_id: "B0X1", title: "FlexiDesk E7", url: "https://amazon.com/dp/B0X1", field: "price", old: 399.99, new: 349.99 },
  { job: "amazon-desks", label: "Amazon: standing desks", item_id: "B0X2", title: "UpLift V2", url: "https://amazon.com/dp/B0X2", field: "in_stock", old: true, new: false },
] });

test("01 accepts signed OpenCLI collector events, one item per event", async () => {
  const out = await run(auth, { items: [{ headers: { "x-svlynna-signature": signed(RPA) } }], raw: [RPA], env: ENV });
  assert.equal(out.length, 2);
  assert.equal(out[0].json.source, "opencli:amazon-desks");
  assert.equal(out[0].json.removed, "price: 399.99");
  assert.equal(out[0].json.added, "price: 349.99");
  assert.equal(out[1].json.added, "in_stock: false");
});

test("01 rejects bad, stale and malformed signatures", async () => {
  const h = (sig) => ({ items: [{ headers: { "x-svlynna-signature": sig } }], raw: [RPA], env: ENV });
  await assert.rejects(run(auth, h(signed(RPA, undefined, "wrong"))), /Bad RPA webhook signature/);
  await assert.rejects(run(auth, h(signed(RPA, Math.floor(Date.now() / 1000) - 3600))), /Stale/);
  await assert.rejects(run(auth, h("t=1,v1=abc")), /Malformed/);
  await assert.rejects(run(auth, { ...h(signed(RPA)), raw: [RPA + " "] }), /Bad RPA webhook signature/);
});

test("01 skips duplicates for 24 hours and expires old entries", async () => {
  const dedupe = codeOf(F1, "Skip duplicates");
  const staticData = {};
  const items = [{ key: "a|1" }, { key: "a|1" }, { key: "b|2" }];
  const first = await run(dedupe, { items, staticData });
  assert.equal(first.length, 2);
  assert.ok(first[0].json.change_id && !("key" in first[0].json));
  assert.equal((await run(dedupe, { items: [{ key: "a|1" }], staticData })).length, 0);
  for (const k of Object.keys(staticData.seen)) staticData.seen[k] -= 25 * 3600 * 1000;
  assert.equal((await run(dedupe, { items: [{ key: "a|1" }], staticData })).length, 1);
});

test("01 routing recomputes % change and applies importance thresholds", async () => {
  const enrich = codeOf(F1, "Decide routing");
  const ai = { category: "price_drop", old_price: 399.99, new_price: 349.99, currency: "USD", importance: 4.6, headline: "x", summary: "y", recommended_action: "z" };
  const { json } = await run(enrich, { json: { ai }, env: {} });
  assert.equal(json.pct_change, -12.5);
  assert.equal(json.importance, 5);
  assert.equal(json.price_line, "399.99 → 349.99 USD (-12.5%)");
  assert.equal(json.notify_slack, true);
  assert.equal(json.notify_email, true);
  const low = await run(enrich, { json: { ai: { ...ai, old_price: null, importance: 2 } }, env: { SLACK_MIN_IMPORTANCE: "3" } });
  assert.equal(low.json.pct_change, null);
  assert.equal(low.json.price_line, "");
  assert.equal(low.json.notify_slack, false);
  const strict = await run(enrich, { json: { ai: { ...ai, importance: 4 } }, env: { EMAIL_MIN_IMPORTANCE: "5" } });
  assert.equal(strict.json.notify_email, false);
});

test("01 Claude node sends the classification schema as a structured output", () => {
  const n = wf(F1).nodes.find((x) => x.name === "Claude · classify change");
  assert.ok(n.parameters.jsonBody.includes("json_schema"));
  assert.ok(n.parameters.jsonBody.includes("price_drop"));
  assert.equal(n.parameters.headerParameters.parameters[0].name, "anthropic-version");
});

const F2 = "02-weekly-competitor-digest.json";
test("02 trims long reports and flags empty weeks", async () => {
  const trim = codeOf(F2, "Trim report");
  const big = "=== Acme Desk\n-old\n+new\n\n=== Beta\n-a\n+b\n".repeat(3000);
  const { json } = await run(trim, { json: { data: big }, env: { REPORT_MAX_CHARS: "1000" } });
  assert.equal(json.has_changes, true);
  assert.equal(json.truncated, true);
  assert.ok(json.report.length < 1100 && json.report.endsWith("characters]"));
  const empty = await run(trim, { json: { data: "" }, env: {} });
  assert.equal(empty.json.has_changes, false);
});

test("02 digest email escapes competitor text", async () => {
  const build = codeOf(F2, "Build email");
  const ai = { headline: "Acme cut desk prices <img src=x onerror=alert(1)>", price_moves: ["Acme Pro: $499 → $449"], product_and_stock: [], messaging_and_policy: [], threats: [], opportunities: ["Bundle offer"], actions: ["Review our desk price"] };
  const { json } = await run(build, { json: { ai, period: "1 Dec – 8 Dec 2026", watches_changed: 4, truncated: false } });
  assert.ok(!json.html.includes("<img"));
  assert.ok(json.html.includes("&lt;img"));
  assert.ok(json.html.includes("Price moves") && !json.html.includes("Threats"), "empty sections are left out");
  assert.ok(json.subject.startsWith("Weekly competitor digest: "));
});

const F3 = "03-sheet-to-watchlist.json";
test("03 turns new sheet rows into watches wired to workflow 01", async () => {
  const rows = codeOf(F3, "New rows → watch settings");
  const env = { N8N_WEBHOOK_HOSTPATH: "http://n8n:5678/webhook/web-change", CHANGEDETECTION_WEBHOOK_TOKEN: "tok 1&2", WATCH_TAG: "competitors" };
  const items = [
    { row_number: 2, url: "https://acme.example/desk", title: "Acme Pro desk", competitor: "Acme", type: "price", threshold_pct: "5" },
    { row_number: 3, url: "https://beta.example/pricing", competitor: "Beta", type: "page" },
    { row_number: 4, url: "https://done.example", watch_uuid: "already" },
    { row_number: 5, url: "javascript:alert(1)" },
    { row_number: 6, url: "" },
  ];
  const out = await run(rows, { items, env });
  assert.equal(out.length, 3);
  const [price, page, bad] = out.map((o) => o.json);
  assert.equal(price.watch.processor, "restock_diff");
  assert.equal(price.watch.processor_config_restock_diff.price_change_threshold_percent, 5);
  assert.equal(price.watch.tag, "Acme,competitors");
  assert.deepEqual(price.watch.notification_urls, ["json://n8n:5678/webhook/web-change?+X-Svlynna-Token=tok%201%262"]);
  assert.equal(price.watch.notification_format, "text");
  assert.equal(price.watch.notification_body, BODY.trimEnd());
  assert.equal(page.watch.processor, "text_json_diff");
  assert.equal(page.watch.processor_config_restock_diff, undefined);
  assert.equal(bad.valid, false);
  assert.match(bad.status, /not an http/);
  const tls = await run(rows, { items: items.slice(0, 1), env: { ...env, N8N_WEBHOOK_TLS: "true" } });
  assert.ok(tls[0].json.watch.notification_urls[0].startsWith("jsons://"));
  await assert.rejects(run(rows, { items, env: {} }), /N8N_WEBHOOK_HOSTPATH/);
});

test("every workflow's connections point at nodes that exist", () => {
  for (const f of [F1, F2, F3]) {
    const w = wf(f);
    const names = new Set(w.nodes.map((n) => n.name));
    for (const [from, { main }] of Object.entries(w.connections)) {
      assert.ok(names.has(from), `${f}: ${from}`);
      for (const out of main) for (const c of out) assert.ok(names.has(c.node), `${f}: ${c.node}`);
    }
  }
});
