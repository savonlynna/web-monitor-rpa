# Competitor Watch: price and page monitoring with AI triage

Know the same morning when a competitor cuts a price, runs out of stock,
launches a product or quietly changes its returns policy, and know what to do
about it. Every change is read and ranked by Claude, logged to a Google Sheet,
and only the ones that matter reach Slack or the manager's inbox. Every
Monday, a digest email sums up the week.

**Try it without installing anything:** download the Windows demo from
[Releases](../../releases/latest) and double-click it. It opens with a sample
brand and three made-up competitors, and you can add real pages to check from
your own computer. No account or API key is needed.

![Overview: the biggest price move of the week and what needs a decision](screenshots/1-overview.png)

## What an e-commerce or brand team gets

- **Watches that cover the whole market:**
  - competitor product pages, for price and stock
  - policy, shipping and deals pages, for wording changes
  - marketplace search results (Amazon and 180+ other sites), for rankings
    and prices, through an RPA collector that uses a real signed-in browser
- **AI triage instead of raw diffs.** Claude sorts each change into one of
  these categories:
  - price cut
  - price rise
  - out of stock
  - back in stock
  - new product
  - promotion
  - policy change
  - page update
  - noise

  It also pulls out the old and new prices, rates the change 1 to 5 and
  writes one concrete next step. Review counters, timestamps and rotating
  banners are filed as noise and bother nobody.
- **Routing your team already uses.** Every change goes to a Google Sheet.
  Importance 3 and up is posted to Slack. Importance 4 and up is emailed to
  the manager. Both thresholds are one setting each.
- **A weekly digest.** Every Monday at 08:00, Claude writes one email from the
  week's changes: price moves, stock, launches, and what to do this week.
- **Onboarding without IT.** Add a row to the Watchlist tab in the sheet, and
  within the hour it is a live watch wired into the alerts.
- **Self-hosted.** One `docker compose up`, on your server or a small VPS.
  Your watch list and history stay with you.

## How it works

```
 competitor pages                     marketplaces (Amazon, eBay, …)
        │                                        │
 changedetection.io                     OpenCLI RPA collector
 (scheduled checks, real Chrome,        (signed-in Chrome, adapters,
  price/restock processor)               diff vs last snapshot)
        │  JSON body + shared token              │  HMAC-signed events
        └──────────────────┬─────────────────────┘
                           ▼
              n8n · 01 Web change alert router
   verify sender → drop duplicates → Claude classifies (JSON schema)
        → routing (% change recomputed in code, thresholds)
                           │
        ┌──────────────────┼───────────────────┐
        ▼                  ▼                   ▼
  Google Sheet       Slack #competitor-   email to the manager
  (every change)     watch (≥ 3)          (≥ 4)

 n8n · 02 Weekly digest: Monday → changedetection API → Claude → email
 n8n · 03 Sheet to watchlist: hourly → new rows → changedetection watches
```

## What's in this repo

| Folder | What it is |
|---|---|
| [n8n-workflows/](n8n-workflows) | The three n8n workflows, ready to import. They are generated from readable source, and every Code node is tested. |
| [rpa-collector/](rpa-collector) | The OpenCLI RPA collector. Node 20, no dependencies. It runs adapter jobs, compares them with the last run and posts signed change events. |
| [deploy/](deploy) | Docker Compose for changedetection.io, a Chrome container and n8n, plus `.env.example`. |
| [desktop-demo/](desktop-demo) | The Windows demo app (Electron). |
| [tests_svlynna/](tests_svlynna) | Checks that the notification template renders valid JSON inside changedetection.io's own template sandbox. |
| `changedetectionio/` and the rest | changedetection.io itself, unchanged. Its original README is in [CHANGEDETECTION.md](CHANGEDETECTION.md). |

## Run it

**1. Start the stack**

```bash
cd deploy
cp .env.example .env    # fill in the three secrets: openssl rand -hex 32
docker compose up -d
```

changedetection.io is then at http://localhost:5000 and n8n at http://localhost:5678.

**2. Import and connect the workflows.** Follow
[n8n-workflows/README.md](n8n-workflows/README.md). You create five
credentials (Anthropic, the changedetection API key, Google Sheets, Slack,
SMTP), pick your spreadsheet and channel, and activate the workflows.

**3. Add competitors.** Add rows to the Watchlist tab, or add watches in
changedetection.io with the notification settings from the workflows README.

**4. Optional: marketplaces.** Install OpenCLI on a computer with Chrome and
schedule the collector. See [rpa-collector/README.md](rpa-collector/README.md).

**Desktop demo from source**

```bash
cd desktop-demo
npm install
npm start          # or: npm run dist  → dist/svlynna-Competitor-Watch-Demo-1.0.0.exe
```

## The desktop demo

| | |
|---|---|
| ![Change feed](screenshots/2-change-feed.png) | ![Policy change with diff and routing](screenshots/3-change-policy.png) |
| Change feed: classified, ranked and filtered | A policy change: what was removed and added, and where it went |
| ![Real page check](screenshots/6-real-page-check.png) | ![Automation flow](screenshots/7-automation-claude-step.png) |
| A real page checked from the app: price and text read, baseline saved | A change stepped through workflow 01, showing Claude's structured answer |

- **Demo mode** (default) shows sample data. Pages you add are really
  fetched, read and compared, then classified by offline rules.
- **Live mode** classifies your changes with Claude (`claude-haiku-5-5`),
  using the same prompt and JSON schema as workflow 01. Your Anthropic key is
  encrypted with Windows' secure storage, and the window never sees it.
- **Send changes to n8n.** You can forward your changes, signed, to a real
  workflow 01, the same way the collector does.

## Built to be trusted with alerts

- **Senders are verified.** changedetection.io must present a shared token,
  compared in constant time. The collector must sign each request with
  HMAC-SHA256, and signatures older than five minutes are refused, so a
  captured request can't be replayed.
- **The model never does arithmetic.** Claude extracts prices into a strict
  JSON schema. The percentage change and the routing are computed in code.
- **No lost or repeated alerts.**
  - Duplicates within 24 hours are dropped.
  - The collector saves a snapshot only after n8n has accepted the events,
    so a failed delivery is retried on the next run.
  - One failing site doesn't stop the other jobs.
- **Safe templating.** The notification body escapes every value with
  `tojson`, so quotes or HTML on a page can't break the JSON. This is tested
  inside changedetection.io's sandboxed Jinja environment.
- **No shell injection.** Collector jobs are passed to OpenCLI as argument
  lists, never through a shell.
- **Fetching is restricted in the desktop app.**
  - It loads only public http(s) addresses, and checks again after every
    redirect.
  - Downloads are capped at 3 MB and 20 seconds.
  - In Docker, changedetection.io may reach only the `n8n` host on the
    private network; every other private address stays blocked.

## Tests

```bash
cd n8n-workflows && npm install && npm test   # 12 tests: every Code node against sample input
cd rpa-collector && npm test                  # 9 tests: OpenCLI envelope, diffs, signing, retries, n8n accepts it
cd desktop-demo && npm test                   # 8 tests: extraction, diff, rules, routing, network guard, Claude call
python -m pytest tests_svlynna                # 3 tests: notification body is valid JSON in the real sandbox
```

GitHub Actions runs all of them, and also checks that the generated workflow
JSON matches its source ([.github/workflows/competitor-watch.yml](.github/workflows/competitor-watch.yml)).
changedetection.io's own CI workflows are kept, inactive, in
`.github/upstream-workflows/`.

## Credits and license

Built on two Apache-2.0 open-source projects:

- **[changedetection.io](https://github.com/dgtlmoon/changedetection.io)**
  by Leigh Morresi (dgtlmoon) and contributors does the page checking,
  restock and price processing, and notifications. The code here is
  upstream, unchanged. The changedetection.io name and logo belong to its
  owners.
- **[OpenCLI](https://github.com/jackwener/OpenCLI)** by jackwener and
  contributors provides the browser-automation adapters the RPA collector
  runs. It is installed separately, not bundled.

svlynna wrote the following on top of them, also released under Apache-2.0
(see [LICENSE](LICENSE) and [NOTICE](NOTICE)):

- the n8n workflows and their generator
- the RPA collector
- the deployment
- the notification template and its tests
- the desktop demo

Use the RPA collector only on sites and accounts whose terms allow automated
access.

---

Made by **svlynna**: AI automation, n8n workflows, RPA and software
integration. More work at [github.com/savonlynna](https://github.com/savonlynna).
