# n8n workflows

Three workflows that turn raw page changes into decisions. Import them in n8n
(**Workflows → Import from file**) or with the CLI:

```bash
docker exec n8n n8n import:workflow --separate --input=/workflows
```

| File | Trigger | What it does |
|---|---|---|
| `01-web-change-alert-router.json` | Webhook `POST /webhook/web-change` | Verifies the sender, drops duplicates, has Claude classify the change and pull out old/new prices, logs every change to Google Sheets, posts important ones to Slack and emails the critical ones. |
| `02-weekly-competitor-digest.json` | Monday 08:00 | Pulls the week's changes for one tag from the changedetection.io API and has Claude write a digest email: price moves, stock changes, new products, what to do. |
| `03-sheet-to-watchlist.json` | Every hour | Reads new rows on a **Watchlist** tab and creates the watches in changedetection.io, already wired to workflow 01. Non-technical staff add competitors by adding a row. |

## Who can post to the webhook

Workflow 01 accepts two senders and rejects everything else with an error:

- **changedetection.io** sends an `X-Svlynna-Token` header, compared in constant time
  with `CHANGEDETECTION_WEBHOOK_TOKEN`.
- **The OpenCLI RPA collector** ([../rpa-collector](../rpa-collector)) signs each body:
  `X-Svlynna-Signature: t=<unix>,v1=HMAC-SHA256(RPA_WEBHOOK_SECRET, "<t>.<body>")`.
  Signatures older than 5 minutes are refused, so a captured request can't be replayed.

## Credentials to create in n8n

| Credential | Type | Used by |
|---|---|---|
| Anthropic API key (x-api-key) | Header Auth, name `x-api-key` | 01, 02 |
| changedetection.io API key (x-api-key) | Header Auth, name `x-api-key` (key from changedetection **Settings → API**) | 02, 03 |
| Google Sheets | Google Sheets OAuth2 | 01, 03 |
| Slack | Slack API | 01 |
| SMTP | SMTP | 01, 02 |

After import, open each Google Sheets node and pick your spreadsheet, and pick the
Slack channel in **Alert #competitor-watch**.

## The spreadsheet

**Change log** tab (written by 01): `received_at, competitor, page, url, category, old_price,
new_price, pct_change, importance, headline, action, source, change_id`.

**Watchlist** tab (read by 03): `url, title, competitor, type, threshold_pct, watch_uuid, status`.
Set `type` to `price` for product pages (changedetection's restock/price processor, alerting
when the price moves more than `threshold_pct`); anything else watches the page text.
The workflow fills in `watch_uuid` and sets `status` to `watching` or `error: …`.

## Environment

Set on the n8n container (see [../deploy/docker-compose.yml](../deploy/docker-compose.yml)):

| Variable | Default | Meaning |
|---|---|---|
| `CHANGEDETECTION_URL` | | API base, e.g. `http://changedetection:5000/api/v1` |
| `CHANGEDETECTION_WEBHOOK_TOKEN` | | shared token for changedetection → n8n |
| `RPA_WEBHOOK_SECRET` | | HMAC secret shared with the RPA collector |
| `N8N_WEBHOOK_HOSTPATH` | | how changedetection reaches n8n, e.g. `n8n:5678/webhook/web-change` |
| `N8N_WEBHOOK_TLS` | `false` | `true` makes new watches post over HTTPS |
| `SLACK_MIN_IMPORTANCE` | `3` | importance (1–5) needed for a Slack alert |
| `EMAIL_MIN_IMPORTANCE` | `4` | importance needed for an email |
| `ALERT_EMAIL_TO`, `DIGEST_EMAIL_TO` | | recipients |
| `WATCH_TAG` | `competitors` | tag the digest reports on |
| `REPORT_MAX_CHARS` | `60000` | how much of the weekly diff Claude reads |

n8n 2.x also needs `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` and `NODE_FUNCTION_ALLOW_BUILTIN=crypto`.

## Connecting watches you already have

Watches made by workflow 03 are wired up already. For existing watches, open the watch (or
**Settings → Notifications** for all of them) and set:

- **Notification URL:** `json://n8n:5678/webhook/web-change?+X-Svlynna-Token=<your token>`
  (`jsons://` for HTTPS)
- **Notification body:** the contents of
  [changedetection-notification-body.jinja](changedetection-notification-body.jinja)
- **Notification format:** Text

The template escapes every value with `tojson`, so quotes, newlines and HTML in a page
can't break the JSON. This is tested against changedetection's own sandbox in
[../tests_svlynna](../tests_svlynna).

## Editing

The JSON files are generated. Edit [_src/build-workflows.mjs](_src/build-workflows.mjs), then:

```bash
npm install
npm run build   # rewrites the three .json files
npm test        # runs every Code node against sample input
```
