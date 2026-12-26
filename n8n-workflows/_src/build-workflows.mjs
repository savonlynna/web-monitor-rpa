// Generates the importable n8n workflow JSON files in ../ from readable JS.
// Run: node n8n-workflows/_src/build-workflows.mjs
//
// Writing workflows as code keeps the embedded JavaScript (Code nodes) and the
// Claude prompts readable and diff-able, instead of escaped JSON strings.

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..");

import { CLAUDE_MODEL, CLASSIFY_SCHEMA, CLASSIFY_SYSTEM } from "./shared.mjs";
export { CLASSIFY_SCHEMA, CLASSIFY_SYSTEM };
const ANTHROPIC_VERSION = "2026-10-21";

// ---------------------------------------------------------------------------
// The changedetection.io notification body. Each watch posts this JSON (as the
// Apprise json:// "message") to workflow 01. Diff tokens are lazy objects in
// changedetection, so they go through |string before |tojson.
// ---------------------------------------------------------------------------
export const NOTIFICATION_BODY = `{"source": "changedetection",
 "watch_uuid": {{ watch_uuid|string|tojson }},
 "title": {{ watch_title|string|tojson }},
 "url": {{ watch_url|string|tojson }},
 "tag": {{ watch_tag|string|tojson }},
 "removed": {{ diff_removed_clean|string|tojson }},
 "added": {{ diff_added_clean|string|tojson }},
 "llm_summary": {{ llm_summary|string|tojson }},
 "diff_url": {{ diff_url|string|tojson }}}`;

let idSeq = 0;
const nid = () => `00000000-0000-4000-8000-${String(++idSeq).padStart(12, "0")}`;

function node(name, type, typeVersion, position, parameters, extra = {}) {
  return { id: nid(), name, type, typeVersion, position, parameters, ...extra };
}

const code = (name, position, jsCode, mode = "runOnceForAllItems") =>
  node(name, "n8n-nodes-base.code", 2, position, { mode, jsCode });

/** HTTP Request to the changedetection.io API (x-api-key header credential). */
function cdio(name, position, method, pathExpr, { body, query, text = false } = {}) {
  const p = {
    method,
    url: `={{ $env.CHANGEDETECTION_URL }}/api/v1${pathExpr}`,
    authentication: "genericCredentialType",
    genericAuthType: "httpHeaderAuth",
    options: text ? { response: { response: { responseFormat: "text" } } } : {},
  };
  if (query) {
    p.sendQuery = true;
    p.queryParameters = { parameters: Object.entries(query).map(([name, value]) => ({ name, value })) };
  }
  if (body) {
    p.sendBody = true;
    p.specifyBody = "json";
    p.jsonBody = body;
  }
  return node(name, "n8n-nodes-base.httpRequest", 4.2, position, p, {
    credentials: { httpHeaderAuth: { id: "", name: "changedetection.io API key (x-api-key)" } },
  });
}

/** Claude Messages API with a JSON-schema structured output. */
function claude(name, position, system, userExpr, schema, maxTokens = 1024) {
  const body =
    "={{ JSON.stringify({\n" +
    `  model: '${CLAUDE_MODEL}',\n` +
    `  max_tokens: ${maxTokens},\n` +
    "  output_config: { effort: 'low', format: { type: 'json_schema', schema: " +
    JSON.stringify(schema) +
    " } },\n" +
    `  system: ${JSON.stringify(system)},\n` +
    `  messages: [{ role: 'user', content: ${userExpr} }]\n` +
    "}) }}";
  return node(name, "n8n-nodes-base.httpRequest", 4.2, position, {
    method: "POST",
    url: "https://api.anthropic.com/v1/messages",
    authentication: "genericCredentialType",
    genericAuthType: "httpHeaderAuth",
    sendHeaders: true,
    headerParameters: {
      parameters: [
        { name: "anthropic-version", value: ANTHROPIC_VERSION },
        { name: "content-type", value: "application/json" },
      ],
    },
    sendBody: true,
    specifyBody: "json",
    jsonBody: body,
    options: { timeout: 60000 },
  }, { credentials: { httpHeaderAuth: { id: "", name: "Anthropic API key (x-api-key)" } } });
}

function parseClaude(name, position, mergeFrom) {
  return code(name, position, `// Claude returns structured output as the text of the first text block.
const res = $json;
if (res.stop_reason === 'refusal') throw new Error('Claude declined this request.');
if (res.stop_reason === 'max_tokens') throw new Error('Claude ran out of tokens; raise max_tokens.');
const text = (res.content || []).find(b => b.type === 'text')?.text;
if (!text) throw new Error('No text block in Claude response');
return { json: { ...$('${mergeFrom}').item.json, ai: JSON.parse(text) } };`, "runOnceForEachItem");
}

function ifNode(name, position, leftExpr) {
  return node(name, "n8n-nodes-base.if", 2.2, position, {
    conditions: {
      options: { caseSensitive: true, typeValidation: "loose", version: 2 },
      combinator: "and",
      conditions: [{ id: nid(), leftValue: leftExpr, rightValue: "", operator: { type: "boolean", operation: "true", singleValue: true } }],
    },
    options: {},
  });
}

const note = (content, position, width = 460, height = 260) =>
  node("Note " + nid().slice(-4), "n8n-nodes-base.stickyNote", 1, position, { content, width, height });

const sheet = (value) => ({ __rl: true, mode: "url", value: value || "https://docs.google.com/spreadsheets/d/REPLACE_WITH_YOUR_SHEET_ID" });
const SHEETS_CRED = { credentials: { googleSheetsOAuth2Api: { id: "", name: "Google Sheets" } } };

function connect(pairs) {
  const c = {};
  for (const [from, to, out = 0, input = 0] of pairs) {
    c[from] ??= { main: [] };
    while (c[from].main.length <= out) c[from].main.push([]);
    c[from].main[out].push({ node: to, type: "main", index: input });
  }
  return c;
}

function workflow(file, name, nodes, pairs, tags) {
  const wf = {
    name,
    nodes,
    connections: connect(pairs),
    settings: { executionOrder: "v1" },
    pinData: {},
    tags: tags.map((t) => ({ name: t })),
    meta: { templateCredsSetupCompleted: false, author: "svlynna" },
  };
  writeFileSync(join(OUT, file), JSON.stringify(wf, null, 2) + "\n");
  console.log("wrote", file);
}

// ---------------------------------------------------------------------------
// 01 — Web change → authenticate → dedupe → Claude classifies → Sheet, Slack, email
// ---------------------------------------------------------------------------

const AUTH_NORMALIZE = `// Two senders post here:
//  - changedetection.io, via its Apprise json:// notification, with a shared token header
//    (X-Svlynna-Token). The JSON body template is in the Apprise "message" field.
//  - the OpenCLI RPA collector, which signs the raw body:
//    X-Svlynna-Signature: t=<unix>,v1=HMAC-SHA256(RPA_WEBHOOK_SECRET, "<t>.<raw body>")
// Both become the same "change" items. Anything else is rejected.
const crypto = require('crypto');
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const clip = (s, n) => String(s ?? '').slice(0, n);
const out = [];
const items = $input.all();
for (let i = 0; i < items.length; i++) {
  const headers = items[i].json.headers || {};
  const raw = (await this.helpers.getBinaryDataBuffer(i, 'data')).toString('utf8');
  const signature = headers['x-svlynna-signature'];
  if (signature) {
    const m = String(signature).match(/^t=(\\d+),v1=([0-9a-f]{64})$/);
    if (!m) throw new Error('Malformed X-Svlynna-Signature');
    const [, t, v1] = m;
    if (Math.abs(Date.now() / 1000 - Number(t)) > 300) throw new Error('Stale RPA webhook');
    const expected = crypto.createHmac('sha256', $env.RPA_WEBHOOK_SECRET).update(t + '.' + raw).digest('hex');
    if (!safeEqual(expected, v1)) throw new Error('Bad RPA webhook signature');
    const payload = JSON.parse(raw);
    for (const e of payload.events || []) {
      out.push({ json: {
        source: 'opencli:' + clip(e.job, 60),
        watch_uuid: '',
        title: clip(e.title, 300),
        url: clip(e.url, 1000),
        tag: clip(e.label || e.job, 100),
        removed: clip(e.field + ': ' + (e.old ?? 'none'), 4000),
        added: clip(e.field + ': ' + (e.new ?? 'none'), 4000),
        llm_summary: '',
        diff_url: '',
        key: [e.job, e.item_id, e.field, e.old, e.new].join('|'),
      } });
    }
    continue;
  }
  const token = headers['x-svlynna-token'];
  if (!token || !$env.CHANGEDETECTION_WEBHOOK_TOKEN || !safeEqual(token, $env.CHANGEDETECTION_WEBHOOK_TOKEN)) {
    throw new Error('Unauthenticated web-change call');
  }
  const body = JSON.parse(raw);
  let c;
  try {
    c = JSON.parse(body.message);
  } catch {
    // A watch still on the default text template: keep the text, use the title as the page name.
    c = { source: 'changedetection', title: body.title || '', added: body.message || '', removed: '' };
  }
  out.push({ json: {
    source: 'changedetection',
    watch_uuid: clip(c.watch_uuid, 64),
    title: clip(c.title, 300),
    url: clip(c.url, 1000),
    tag: clip(c.tag, 100),
    removed: clip(c.removed, 4000),
    added: clip(c.added, 4000),
    llm_summary: clip(c.llm_summary, 1000),
    diff_url: clip(c.diff_url, 1000),
    key: [c.watch_uuid || c.url, c.removed, c.added].join('|'),
  } });
}
return out;`;

const DEDUPE = `// changedetection retries failed notifications and the collector can re-send after a
// crash, so drop a change already seen in the last 24 hours (kept in workflow static data).
const store = $getWorkflowStaticData('global');
const seen = store.seen || {};
const now = Date.now();
for (const [k, at] of Object.entries(seen)) if (now - at > 86400000) delete seen[k];
const crypto = require('crypto');
const fresh = [];
for (const item of $input.all()) {
  const h = crypto.createHash('sha256').update(item.json.key).digest('hex').slice(0, 32);
  if (seen[h]) continue;
  seen[h] = now;
  const { key, ...change } = item.json;
  fresh.push({ json: { ...change, change_id: h, received_at: new Date(now).toISOString() } });
}
store.seen = seen;
return fresh;`;

const ENRICH = `// Recompute the % change from the extracted prices (never trust model arithmetic)
// and decide where the alert goes.
const { ai } = $json;
const pct = (ai.old_price && ai.new_price) ? Math.round(((ai.new_price - ai.old_price) / ai.old_price) * 1000) / 10 : null;
const importance = Math.min(5, Math.max(1, Math.round(Number(ai.importance) || 1)));
const icon = { price_drop: ':small_red_triangle_down:', price_increase: ':small_red_triangle:', back_in_stock: ':white_check_mark:',
  out_of_stock: ':no_entry:', new_product: ':new:', promotion: ':label:', policy_change: ':scroll:' }[ai.category] || ':mag:';
const priceLine = (ai.old_price != null && ai.new_price != null)
  ? \`\${ai.old_price} → \${ai.new_price} \${ai.currency || ''}\${pct != null ? \` (\${pct > 0 ? '+' : ''}\${pct}%)\` : ''}\`.trim()
  : '';
return { json: { ...$json, pct_change: pct, importance, icon, price_line: priceLine,
  notify_slack: importance >= Number($env.SLACK_MIN_IMPORTANCE || 3),
  notify_email: importance >= Number($env.EMAIL_MIN_IMPORTANCE || 4) } };`;

{
  idSeq = 100;
  const P = "$('Decide routing').item.json";
  const nodes = [
    note("## 01 · Web change alert router\n\nchangedetection.io (token) and the OpenCLI RPA collector (HMAC) post changes here → drop duplicates → Claude classifies the change and pulls out prices → every change is logged to Google Sheets → importance ≥ 3 goes to Slack, ≥ 4 also emails the manager.\n\n**Env:** `CHANGEDETECTION_WEBHOOK_TOKEN`, `RPA_WEBHOOK_SECRET`, optional `SLACK_MIN_IMPORTANCE`, `EMAIL_MIN_IMPORTANCE`, `ALERT_EMAIL_TO`. Needs `NODE_FUNCTION_ALLOW_BUILTIN=crypto` and `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`.", [-60, -340], 560, 260),
    node("Web change webhook", "n8n-nodes-base.webhook", 2, [0, 0], { httpMethod: "POST", path: "web-change", options: { rawBody: true } },
      { webhookId: "b4c5d6e7-0001-4000-8000-000000000001" }),
    code("Authenticate & normalize", [220, 0], AUTH_NORMALIZE),
    code("Skip duplicates", [440, 0], DEDUPE),
    claude("Claude · classify change", [660, 0], CLASSIFY_SYSTEM,
      "'Page: ' + $json.title + ' (' + $json.url + ')\\nGroup: ' + ($json.tag || 'none') + '\\nSource: ' + $json.source + '\\n\\nRemoved:\\n' + ($json.removed || '(nothing)') + '\\n\\nAdded:\\n' + ($json.added || '(nothing)') + ($json.llm_summary ? '\\n\\nMonitor summary: ' + $json.llm_summary : '')",
      CLASSIFY_SCHEMA),
    parseClaude("Parse classification", [880, 0], "Skip duplicates"),
    code("Decide routing", [1100, 0], ENRICH, "runOnceForEachItem"),
    node("Log to Google Sheet", "n8n-nodes-base.googleSheets", 4.5, [1320, 0], {
      operation: "append",
      documentId: sheet(),
      sheetName: { __rl: true, mode: "name", value: "Change log" },
      columns: {
        mappingMode: "defineBelow",
        value: {
          received_at: `={{ ${P}.received_at }}`,
          competitor: `={{ ${P}.tag }}`,
          page: `={{ ${P}.title }}`,
          url: `={{ ${P}.url }}`,
          category: `={{ ${P}.ai.category }}`,
          old_price: `={{ ${P}.ai.old_price }}`,
          new_price: `={{ ${P}.ai.new_price }}`,
          pct_change: `={{ ${P}.pct_change }}`,
          importance: `={{ ${P}.importance }}`,
          headline: `={{ ${P}.ai.headline }}`,
          action: `={{ ${P}.ai.recommended_action }}`,
          source: `={{ ${P}.source }}`,
          change_id: `={{ ${P}.change_id }}`,
        },
        matchingColumns: [],
        schema: [],
      },
      options: {},
    }, SHEETS_CRED),
    ifNode("Importance ≥ Slack level?", [1540, 0], `={{ ${P}.notify_slack }}`),
    node("Alert #competitor-watch", "n8n-nodes-base.slack", 2.3, [1760, -100], {
      select: "channel",
      channelId: { __rl: true, mode: "name", value: "#competitor-watch" },
      text: `={{ ${P}.icon }} *{{ ${P}.ai.headline }}*  (importance {{ ${P}.importance }}/5)\n{{ ${P}.price_line ? '*Price:* ' + ${P}.price_line + '\\n' : '' }}{{ ${P}.ai.summary }}\n*Suggested:* {{ ${P}.ai.recommended_action }}\n<{{ ${P}.url }}|Open page>{{ ${P}.diff_url ? '  ·  <' + ${P}.diff_url + '|See the diff>' : '' }}`,
      otherOptions: {},
    }, { credentials: { slackApi: { id: "", name: "Slack" } } }),
    ifNode("Importance ≥ email level?", [1980, -100], `={{ ${P}.notify_email }}`),
    node("Email the manager", "n8n-nodes-base.emailSend", 2.1, [2200, -180], {
      fromEmail: "competitor-watch@example.com",
      toEmail: "={{ $env.ALERT_EMAIL_TO || 'manager@example.com' }}",
      subject: `=Competitor alert: {{ ${P}.ai.headline }}`,
      emailFormat: "text",
      text: `={{ ${P}.ai.headline }}\n\n{{ ${P}.price_line ? 'Price: ' + ${P}.price_line + '\\n' : '' }}{{ ${P}.ai.summary }}\n\nSuggested action: {{ ${P}.ai.recommended_action }}\n\nPage: {{ ${P}.url }}\n{{ ${P}.diff_url ? 'Diff: ' + ${P}.diff_url : '' }}`,
      options: {},
    }, { credentials: { smtp: { id: "", name: "SMTP" } } }),
  ];
  workflow("01-web-change-alert-router.json", "svlynna · 01 Web change alert router (AI)", nodes, [
    ["Web change webhook", "Authenticate & normalize"],
    ["Authenticate & normalize", "Skip duplicates"],
    ["Skip duplicates", "Claude · classify change"],
    ["Claude · classify change", "Parse classification"],
    ["Parse classification", "Decide routing"],
    ["Decide routing", "Log to Google Sheet"],
    ["Log to Google Sheet", "Importance ≥ Slack level?"],
    ["Importance ≥ Slack level?", "Alert #competitor-watch", 0],
    ["Alert #competitor-watch", "Importance ≥ email level?"],
    ["Importance ≥ email level?", "Email the manager", 0],
  ], ["svlynna", "changedetection", "RPA", "AI"]);
}

// ---------------------------------------------------------------------------
// 02 — Weekly competitor digest from changedetection's /changes report
// ---------------------------------------------------------------------------

export const DIGEST_SCHEMA = {
  type: "object",
  properties: {
    headline: { type: "string" },
    price_moves: { type: "array", items: { type: "string" } },
    product_and_stock: { type: "array", items: { type: "string" } },
    messaging_and_policy: { type: "array", items: { type: "string" } },
    threats: { type: "array", items: { type: "string" } },
    opportunities: { type: "array", items: { type: "string" } },
    actions: { type: "array", items: { type: "string" } },
  },
  required: ["headline", "price_moves", "product_and_stock", "messaging_and_policy", "threats", "opportunities", "actions"],
  additionalProperties: false,
};

const TRIM_REPORT = `// The /changes report is a set of unified diffs, one block per watch. Keep the prompt
// bounded: cut at REPORT_MAX_CHARS and say so, so the digest can mention it.
const max = Number($env.REPORT_MAX_CHARS || 60000);
const report = String($json.data ?? $json.body ?? '').trim();
const watches = (report.match(/^=== /gm) || []).length || (report ? report.split(/\\n{2,}(?=\\S)/).length : 0);
return { json: {
  has_changes: report.length > 0,
  watches_changed: watches,
  truncated: report.length > max,
  report: report.length > max ? report.slice(0, max) + '\\n[... report cut at ' + max + ' characters]' : report,
  period: $now.minus({ days: 7 }).toFormat('d LLL') + ' – ' + $now.toFormat('d LLL yyyy'),
} };`;

const BUILD_DIGEST = `// HTML email. Model text is escaped: a competitor page could contain markup.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const { ai, period, watches_changed, truncated } = $json;
const section = (title, list) => list && list.length
  ? \`<h3 style="margin:18px 0 6px">\${esc(title)}</h3><ul>\${list.map(x => \`<li>\${esc(x)}</li>\`).join('')}</ul>\` : '';
const html = \`<div style="font-family:Segoe UI,Arial,sans-serif;max-width:640px">
<p style="color:#555">Competitor watch, \${esc(period)}. \${watches_changed} pages changed.\${truncated ? ' (Long report: summary covers the first part.)' : ''}</p>
<h2 style="margin:0">\${esc(ai.headline)}</h2>
\${section('Price moves', ai.price_moves)}\${section('Products and stock', ai.product_and_stock)}\${section('Messaging and policy', ai.messaging_and_policy)}
\${section('Threats', ai.threats)}\${section('Opportunities', ai.opportunities)}\${section('What to do this week', ai.actions)}
</div>\`;
return { json: { subject: 'Weekly competitor digest: ' + ai.headline, html } };`;

{
  idSeq = 200;
  const nodes = [
    note("## 02 · Weekly competitor digest\n\nEvery Monday 08:00 → changedetection.io `/api/v1/changes` (last 7 days, one tag) → Claude writes a briefing: price moves, stock, messaging, threats, opportunities, actions → HTML email.\n\n**Env:** `CHANGEDETECTION_URL`, `WATCH_TAG` (default `competitors`), `DIGEST_EMAIL_TO`.", [-60, -320], 520, 220),
    node("Every Monday 08:00", "n8n-nodes-base.scheduleTrigger", 1.2, [0, 0], {
      rule: { interval: [{ field: "cronExpression", expression: "0 8 * * 1" }] },
    }),
    cdio("Changes in the last 7 days", [220, 0], "GET", "/changes", {
      query: {
        from: "={{ $now.minus({ days: 7 }).toUTC().toISO() }}",
        tag: "={{ $env.WATCH_TAG || 'competitors' }}",
        format: "unified",
        context: "1",
        max_lines_per_watch: "80",
        limit: "200",
      },
      text: true,
    }),
    code("Trim report", [440, 0], TRIM_REPORT, "runOnceForEachItem"),
    ifNode("Anything changed?", [660, 0], "={{ $json.has_changes }}"),
    claude("Claude · write digest", [880, -80],
      "You write a weekly competitor briefing for a small e-commerce team from a report of web page diffs (lines starting with - were removed, + were added). Use only what the report shows; name the competitor or product in every item; give prices exactly as shown. Max 5 items per list, each under 25 words. Empty lists are fine.",
      "'Period: ' + $json.period + '\\n\\n' + $json.report",
      DIGEST_SCHEMA, 2048),
    parseClaude("Parse digest", [1100, -80], "Trim report"),
    code("Build email", [1320, -80], BUILD_DIGEST, "runOnceForEachItem"),
    node("Send digest", "n8n-nodes-base.emailSend", 2.1, [1540, -80], {
      fromEmail: "competitor-watch@example.com",
      toEmail: "={{ $env.DIGEST_EMAIL_TO || 'team@example.com' }}",
      subject: "={{ $json.subject }}",
      emailFormat: "html",
      html: "={{ $json.html }}",
      options: {},
    }, { credentials: { smtp: { id: "", name: "SMTP" } } }),
  ];
  workflow("02-weekly-competitor-digest.json", "svlynna · 02 Weekly competitor digest (AI)", nodes, [
    ["Every Monday 08:00", "Changes in the last 7 days"],
    ["Changes in the last 7 days", "Trim report"],
    ["Trim report", "Anything changed?"],
    ["Anything changed?", "Claude · write digest", 0],
    ["Claude · write digest", "Parse digest"],
    ["Parse digest", "Build email"],
    ["Build email", "Send digest"],
  ], ["svlynna", "changedetection", "AI", "reporting"]);
}

// ---------------------------------------------------------------------------
// 03 — Google Sheet watchlist → changedetection watches, wired to workflow 01
// ---------------------------------------------------------------------------

const ROWS_TO_WATCHES = `// Sheet columns: url | title | competitor | type (price or page) | threshold_pct | watch_uuid | status
// New rows (url set, no watch_uuid) become changedetection watches that already post to
// workflow 01 with the JSON body template. Bad rows are reported back to the sheet.
const BODY = ${JSON.stringify(NOTIFICATION_BODY)};
const hook = String($env.N8N_WEBHOOK_HOSTPATH || '').replace(/^https?:\\/\\//, '');
if (!hook) throw new Error('Set N8N_WEBHOOK_HOSTPATH, e.g. n8n:5678/webhook/web-change');
const scheme = String($env.N8N_WEBHOOK_TLS) === 'true' ? 'jsons' : 'json';
const notifyUrl = scheme + '://' + hook + '?+X-Svlynna-Token=' + encodeURIComponent($env.CHANGEDETECTION_WEBHOOK_TOKEN || '');
const out = [];
for (const { json: row } of $input.all()) {
  const url = String(row.url || '').trim();
  if (!url || String(row.watch_uuid || '').trim()) continue;
  let ok = false;
  try { ok = ['http:', 'https:'].includes(new URL(url).protocol); } catch {}
  if (!ok) { out.push({ json: { url, row_number: row.row_number, valid: false, status: 'error: not an http(s) URL' } }); continue; }
  const price = String(row.type || '').toLowerCase().startsWith('price');
  const threshold = Number(row.threshold_pct);
  const watch = {
    url,
    title: String(row.title || '').trim() || undefined,
    tag: [String(row.competitor || '').trim(), $env.WATCH_TAG || 'competitors'].filter(Boolean).join(','),
    processor: price ? 'restock_diff' : 'text_json_diff',
    notification_urls: [notifyUrl],
    notification_title: 'Change: {{ watch_title }}',
    notification_body: BODY,
    notification_format: 'text',
  };
  if (price) watch.processor_config_restock_diff = {
    in_stock_processing: 'all_changes',
    follow_price_changes: true,
    price_change_threshold_percent: threshold > 0 && threshold <= 100 ? threshold : null,
  };
  out.push({ json: { url, row_number: row.row_number, valid: true, watch } });
}
return out;`;

{
  idSeq = 300;
  const nodes = [
    note("## 03 · Google Sheet → watchlist\n\nEvery hour → read the *Watchlist* tab → each new URL becomes a changedetection.io watch (price pages use the restock/price processor) that already sends its changes to workflow 01 → the watch ID and status are written back to the sheet.\n\n**Env:** `CHANGEDETECTION_URL`, `N8N_WEBHOOK_HOSTPATH` (as changedetection reaches n8n, e.g. `n8n:5678/webhook/web-change`), `CHANGEDETECTION_WEBHOOK_TOKEN`, `WATCH_TAG`.", [-60, -340], 560, 240),
    node("Every hour", "n8n-nodes-base.scheduleTrigger", 1.2, [0, 0], { rule: { interval: [{ field: "hours", hoursInterval: 1 }] } }),
    node("Read Watchlist tab", "n8n-nodes-base.googleSheets", 4.5, [220, 0], {
      documentId: sheet(),
      sheetName: { __rl: true, mode: "name", value: "Watchlist" },
      options: {},
    }, SHEETS_CRED),
    code("New rows → watch settings", [440, 0], ROWS_TO_WATCHES),
    ifNode("Valid URL?", [660, 0], "={{ $json.valid }}"),
    cdio("Create watch", [880, -80], "POST", "/watch", { body: "={{ JSON.stringify($json.watch) }}" }),
    node("Mark row: watching", "n8n-nodes-base.googleSheets", 4.5, [1100, -80], {
      operation: "update",
      documentId: sheet(),
      sheetName: { __rl: true, mode: "name", value: "Watchlist" },
      columns: {
        mappingMode: "defineBelow",
        value: {
          row_number: "={{ $('New rows → watch settings').item.json.row_number }}",
          watch_uuid: "={{ $json.uuid }}",
          status: "=watching since {{ $now.toFormat('yyyy-LL-dd') }}",
        },
        matchingColumns: ["row_number"],
        schema: [],
      },
      options: {},
    }, SHEETS_CRED),
    node("Mark row: error", "n8n-nodes-base.googleSheets", 4.5, [880, 120], {
      operation: "update",
      documentId: sheet(),
      sheetName: { __rl: true, mode: "name", value: "Watchlist" },
      columns: {
        mappingMode: "defineBelow",
        value: { row_number: "={{ $json.row_number }}", status: "={{ $json.status }}" },
        matchingColumns: ["row_number"],
        schema: [],
      },
      options: {},
    }, SHEETS_CRED),
  ];
  workflow("03-sheet-to-watchlist.json", "svlynna · 03 Google Sheet → changedetection watchlist", nodes, [
    ["Every hour", "Read Watchlist tab"],
    ["Read Watchlist tab", "New rows → watch settings"],
    ["New rows → watch settings", "Valid URL?"],
    ["Valid URL?", "Create watch", 0],
    ["Create watch", "Mark row: watching"],
    ["Valid URL?", "Mark row: error", 1],
  ], ["svlynna", "changedetection", "Google Sheets", "integration"]);
}

writeFileSync(join(OUT, "changedetection-notification-body.jinja"), NOTIFICATION_BODY + "\n");
console.log("wrote changedetection-notification-body.jinja");
