import { test } from "node:test";
import assert from "node:assert/strict";
import { extractPage, parsePrice, htmlToText } from "../lib/extract.mjs";
import { diffLines, compareSnapshots } from "../lib/diff.mjs";
import { classifyByRules, decideRouting } from "../lib/rules.mjs";
import { isPrivateAddress, checkUrl, fetchPage } from "../lib/net-guard.mjs";
import { classifyWithClaude } from "../lib/claude.mjs";
import { CLASSIFY_SCHEMA } from "../lib/shared.mjs";

const productPage = (price, availability = "https://schema.org/InStock", extra = "") => `<!doctype html><html><head><title>Deskwell Pro | Deskwell</title>
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Deskwell"},
{"@type":"Product","name":"Deskwell Pro 60\\"","offers":{"@type":"Offer","price":"${price}","priceCurrency":"USD","availability":"${availability}"}}]}</script>
<style>.x{color:red}</style><script>var tracking = 1;</script></head>
<body><h1>Deskwell Pro 60&quot;</h1><p>Dual motor &amp; memory presets</p>${extra}<footer>&copy; 2026 Deskwell</footer></body></html>`;

test("prices in US, EU and symbol formats", () => {
  assert.equal(parsePrice("1,299.00"), 1299);
  assert.equal(parsePrice("1.299,00"), 1299);
  assert.equal(parsePrice("$449"), 449);
  assert.equal(parsePrice("12,5"), 12.5);
  assert.equal(parsePrice(""), null);
  assert.equal(parsePrice(0), null);
});

test("extractPage reads JSON-LD inside @graph and strips scripts from the text", () => {
  const p = extractPage(productPage("449.00"));
  assert.deepEqual([p.title, p.price, p.currency, p.in_stock, p.price_source], ['Deskwell Pro 60"', 449, "USD", true, "structured"]);
  assert.match(p.text, /Dual motor & memory presets/);
  assert.doesNotMatch(p.text, /tracking|color:red/);
});

test("extractPage falls back to meta tags, then a price in the text", () => {
  const meta = extractPage(`<meta property="og:title" content="Liftline Air"><meta property="product:price:amount" content="389.5"><meta property="product:price:currency" content="eur">`);
  assert.deepEqual([meta.title, meta.price, meta.currency], ["Liftline Air", 389.5, "EUR"]);
  const text = extractPage(`<title>Sale</title><p>Now only £1,049.99 while stocks last</p>`);
  assert.deepEqual([text.price, text.currency, text.price_source], [1049.99, "GBP", "text"]);
  assert.equal(extractPage("<p>About us</p>").price, null);
});

test("snapshot comparison: price, stock and text lines", () => {
  const a = extractPage(productPage("449.00"));
  const b = extractPage(productPage("399.00", "https://schema.org/OutOfStock", "<p>Spring sale: 10% off</p>"));
  const c = compareSnapshots(a, b);
  assert.match(c.removed, /^price: 449 USD\nstock: in stock/);
  assert.match(c.added, /price: 399 USD\nstock: out of stock\nSpring sale: 10% off/);
  assert.equal(compareSnapshots(a, extractPage(productPage("449.00"))), null);
  assert.equal(compareSnapshots(null, a), null);
  const long = diffLines("", Array.from({ length: 50 }, (_, i) => "line " + i).join("\n"), 10);
  assert.match(long.added, /… 40 more lines$/);
});

test("rules classifier covers stock, price, promo, policy and noise", () => {
  const base = { title: "Deskwell Pro", currency: "USD" };
  assert.equal(classifyByRules({ ...base, old_stock: true, new_stock: false }).category, "out_of_stock");
  const drop = classifyByRules({ ...base, old_price: 449, new_price: 399 });
  assert.deepEqual([drop.category, drop.importance], ["price_drop", 5]);
  assert.equal(classifyByRules({ ...base, old_price: 400, new_price: 410 }).category, "price_increase");
  assert.equal(classifyByRules({ ...base, added: "Black Friday: 20% off all desks" }).category, "promotion");
  assert.equal(classifyByRules({ ...base, added: "Returns now accepted within 14 days" }).category, "policy_change");
  const noise = classifyByRules({ ...base, removed: "© 2025 Deskwell", added: "© 2026 Deskwell" });
  assert.deepEqual([noise.category, noise.old_price], ["noise", null]);
  // Every rules result has exactly the schema's fields.
  assert.deepEqual(Object.keys(drop).sort(), [...CLASSIFY_SCHEMA.required].sort());
});

test("routing matches workflow 01 thresholds", () => {
  assert.deepEqual(decideRouting({ importance: 4.6, old_price: 449, new_price: 399 }), { pct_change: -11.1, importance: 5, sheet: true, slack: true, email: true });
  assert.deepEqual(decideRouting({ importance: 3 }), { pct_change: null, importance: 3, sheet: true, slack: true, email: false });
  assert.equal(decideRouting({ importance: 9 }).importance, 5);
  assert.equal(decideRouting({ importance: "x" }).slack, false);
});

test("network guard blocks private targets, including after a redirect", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1", "100.64.0.1"]) assert.ok(isPrivateAddress(ip), ip);
  for (const ip of ["8.8.8.8", "172.32.0.1", "2606:4700::1111"]) assert.ok(!isPrivateAddress(ip), ip);
  assert.throws(() => checkUrl("file:///etc/passwd"), /Only http/);
  assert.throws(() => checkUrl("deskwell.example"), /full link/);
  const resolve = async (h) => (h === "evil.example" ? [{ address: "10.0.0.5" }] : [{ address: "93.184.215.14" }]);
  await assert.rejects(fetchPage("http://localhost:5678/", { resolve: async () => [{ address: "127.0.0.1" }] }), /private network/);
  const redirecting = async (u) => ({ status: 302, ok: false, headers: new Headers({ location: "http://evil.example/admin" }) });
  await assert.rejects(fetchPage("https://shop.example/", { resolve, fetchImpl: redirecting }), /private network/);
  const ok = async () => new Response("<title>Hi</title>", { status: 200 });
  assert.equal((await fetchPage("https://shop.example/", { resolve, fetchImpl: ok })).html, "<title>Hi</title>");
  const big = async () => new Response("x".repeat(2000), { status: 200 });
  await assert.rejects(fetchPage("https://shop.example/", { resolve, fetchImpl: big, maxBytes: 1000 }), /larger/);
  await assert.rejects(fetchPage("https://shop.example/", { resolve, fetchImpl: async () => new Response("", { status: 403 }) }), /blocks automated visits/);
});

test("Claude call uses the shared schema and handles refusals and API errors", async () => {
  class APIError extends Error { constructor(s, m) { super(m); this.status = s; } }
  class AuthenticationError extends APIError {}
  const Anthropic = { APIError, AuthenticationError, RateLimitError: class extends APIError {}, APIConnectionError: class extends APIError {} };
  let sent;
  const answer = { category: "price_drop", old_price: 449, new_price: 399, currency: "USD", importance: 5, headline: "h", summary: "s", recommended_action: "a" };
  const client = { messages: { create: async (req) => { sent = req; return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer) }] }; } } };
  assert.deepEqual(await classifyWithClaude(client, { title: "Deskwell Pro", url: "https://x", source: "desktop", removed: "price: 449", added: "price: 399" }, Anthropic), answer);
  assert.equal(sent.model, "claude-haiku-5-5");
  assert.equal(sent.output_config.format.schema, CLASSIFY_SCHEMA);
  assert.match(sent.messages[0].content, /Removed:\nprice: 449\n\nAdded:\nprice: 399/);
  const refusing = { messages: { create: async () => ({ stop_reason: "refusal", content: [] }) } };
  await assert.rejects(classifyWithClaude(refusing, {}, Anthropic), /declined/);
  const badKey = { messages: { create: async () => { throw new AuthenticationError(401, "invalid x-api-key"); } } };
  await assert.rejects(classifyWithClaude(badKey, {}, Anthropic), /key was rejected/);
});
