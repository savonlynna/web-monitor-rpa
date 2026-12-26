# Portfolio: Competitor Watch, price and page monitoring with AI triage

A portfolio build by svlynna. It is a working demo, not client work: the brand
and the three competitors in the demo are made up.

## Upwork portfolio entry (ready to paste)

**Project title**
Competitor price monitoring with AI alerts: n8n, RPA and Google Sheets

**Your role**
Solo developer: workflow design, RPA collector, AI triage, deployment, desktop demo

**Project description**
I built a competitor-monitoring system for e-commerce teams. It watches competitor product, policy and deals pages, and marketplace listings through browser automation (RPA). Claude sorts each change into nine types, such as price cut, out of stock or noise, extracts the prices and rates the change 1 to 5. Every change goes to a Google Sheet, important ones to Slack and email, and a Monday digest sums up the week. It runs on three n8n workflows, self-hosted with Docker. Portfolio demo with made-up competitors.

**Skills**
Robotic Process Automation · n8n · Automated Workflow · AI Automation · Software Integration

**Media to upload, in this order**

| # | File | Caption |
|---|---|---|
| 1 | `screenshots/1-overview.png` | The week's biggest price move and what needs a decision |
| 2 | `screenshots/2-change-feed.png` | Every change classified, ranked and filtered |
| 3 | `screenshots/3-change-policy.png` | A returns-policy change: what was removed and added, and where it was sent |
| 4 | `screenshots/7-automation-claude-step.png` | A change stepped through the n8n workflow, with Claude's structured answer |
| 5 | `screenshots/6-real-page-check.png` | A real web page checked from the app |

**Links**
- Code: https://github.com/savonlynna/svlynna_web-monitor-rpa
- Windows demo: https://github.com/savonlynna/svlynna_web-monitor-rpa/releases/latest

## Case study

### The problem

Online sellers find out about a competitor's price cut or a new returns policy
days late, usually from a customer. Page-change tools exist, but they send a
raw diff for every timestamp and review count, so people stop reading the
alerts.

### What I built

I combined two open-source tools, [changedetection.io](https://github.com/dgtlmoon/changedetection.io)
for page checks and [OpenCLI](https://github.com/jackwener/OpenCLI) for
browser automation, and wrote the parts that turn changes into decisions:

- **Watches across the market:**
  - competitor product pages, for price and stock
  - policy, shipping and deals pages, for wording changes
  - marketplace search results, through an RPA (robotic process automation)
    collector that drives a real browser signed in to your own account. Use
    it only where the site's terms allow automated access.
- **AI triage instead of raw diffs.** Claude sorts each change into nine
  categories, from price cut and out of stock to policy change and noise. It
  extracts the old and new prices, rates the change 1 to 5 and writes one
  concrete next step.
- **Three n8n workflows:**
  1. the alert router: every change goes to a Google Sheet, importance 3 and
     up to Slack, and 4 and up to the manager by email
  2. a Monday 08:00 digest email, written by Claude from the week's changes
  3. watchlist onboarding: a new row in the sheet becomes a live watch within
     the hour
- **Self-hosted** with one `docker compose up`.
- **A Windows desktop demo** that shows the feed and the workflow, and checks
  real pages from your own computer.

### How it works

```
competitor pages               marketplaces (Amazon, eBay, …)
changedetection.io             RPA collector (signed-in Chrome)
        └──── token / HMAC-signed events ────┘
                         ▼
     n8n: verify sender → drop duplicates → Claude classifies (JSON)
          → % change computed in code → thresholds
                         ▼
     Google Sheet (all) · Slack (≥ 3) · manager email (≥ 4)
```

### Built to be trusted

- **Senders are verified.** Page checks must present a shared password
  (token). The collector signs every request, and n8n refuses signatures more than 5
  minutes old.
- **The model never does arithmetic.** Claude only extracts the prices; the
  percentage change and the routing are computed in code.
- **Built not to lose or repeat alerts.** Duplicates within 24 hours are dropped. The
  collector saves its snapshot only after n8n accepts the events, so a failed
  delivery is retried on the next run.
- **Safe by default.** Page text can't break the alert JSON. Collector jobs
  never pass through a shell. The desktop app fetches only public addresses,
  with size and time limits.

### What's real and what's sample

- **Sample:** the brand, the competitors and the change history in the demo.
- **Real:**
  - the workflows, the collector, the deployment files and the code
  - page checks you add in the desktop app, which fetch and compare the live
    page
  - live mode, which classifies those changes with Claude using your own key

### What I verified

- 32 automated tests cover:
  - every n8n Code node, against sample input
  - the collector's output parsing, diffs, signing and retries
  - the desktop app's extraction, rules and network guard
  - the alert template, rendered inside changedetection.io's own sandbox
- The RPA collector ran end to end against a real OpenCLI install.
- The packaged Windows app checked a real web page twice, and saw the change.
- Not yet run: the full Docker stack with live Slack, Sheets and email
  accounts.

### Tech stack

- **Page monitoring:** changedetection.io, with a headless Chrome container
- **Automation:** n8n
- **RPA:** OpenCLI, driven by a Node.js collector
- **AI:** the Claude API (`claude-haiku-5-5`) with structured outputs
- **Outputs:** Google Sheets, Slack, email
- **Deployment:** Docker Compose
- **Desktop demo:** Electron

### Credits

changedetection.io (by Leigh Morresi and contributors) and OpenCLI (by
jackwener and contributors) are Apache-2.0 open-source projects, used
unchanged. The workflows, collector, deployment, templates and desktop demo
are my additions, also under Apache-2.0.

## For proposals

> I built Competitor Watch, which monitors competitor prices, stock and policy
> pages, plus marketplace listings through browser automation. Claude ranks
> each change, so only the ones that matter reach Slack or email, and
> everything is logged to a Google Sheet through n8n. Try the offline Windows demo, with no account or key needed:
> https://github.com/savonlynna/svlynna_web-monitor-rpa/releases/latest (code:
> https://github.com/savonlynna/svlynna_web-monitor-rpa). I'd set it up for
> your competitors and your team's tools.
