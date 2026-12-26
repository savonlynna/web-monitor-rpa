# OpenCLI RPA collector

Some of the data you want to watch isn't on a plain web page: marketplace search
rankings, prices that only show when signed in, or sites that block simple
fetchers. [OpenCLI](https://github.com/jackwener/OpenCLI) drives a real Chrome
session with ready-made adapters for 180+ sites (Amazon, eBay, CoinGecko, GitHub, …).

This collector runs OpenCLI jobs on a schedule, compares the results with the last
run and sends only what changed to the n8n router (workflow 01), signed with HMAC.
No dependencies beyond Node 20.

```
OpenCLI job → items → compare with state/<job>.json → events → signed POST → n8n
```

## Set up

```bash
npm i -g @jackwener/opencli        # then follow its setup for the Chrome extension
cp collector.config.example.json collector.config.json
export N8N_WEBHOOK_URL=http://localhost:5678/webhook/web-change
export RPA_WEBHOOK_SECRET=<same value as in n8n>
node collector.mjs --dry-run       # prints the changes, sends and saves nothing
node collector.mjs                 # one pass
node collector.mjs --every 30m     # keep running
```

The first pass of each job only saves a baseline. On Windows, if `opencli` isn't
found, set `OPENCLI_BIN` to its `dist/src/main.js`.

## Jobs

```json
{
  "id": "amazon-search-standing-desk",
  "label": "Amazon: 'standing desk' top 20",
  "command": ["amazon", "search", "standing desk", "--limit", "20"],
  "fields": { "id": "asin", "price": "price_value" },
  "compare": { "track": ["price", "rank"], "minPricePct": 2, "minRankMove": 3, "listings": true }
}
```

- `command` is the OpenCLI command as a list. It is passed straight to the process,
  never through a shell, so a search term can't run commands.
- `fields` maps adapter fields to `id, title, url, price, currency, rank, in_stock`
  (dot paths allowed). The defaults fit OpenCLI's Amazon adapters.
- `compare` (or `defaults` for all jobs) sets what counts as a change: price moves
  of at least `minPricePct`%, rank moves of at least `minRankMove` places, stock flips,
  and items that appear or drop out (`listings`).

Each change becomes one event:

```json
{ "job": "amazon-search-standing-desk", "label": "Amazon: 'standing desk' top 20",
  "item_id": "B0FJS72893", "title": "…", "url": "https://www.amazon.com/dp/B0FJS72893",
  "field": "price", "old": 399.99, "new": 349.99, "pct_change": -12.5, "currency": "USD" }
```

## Behaviour you can rely on

- Snapshots are saved only after n8n accepts the events, so a failed delivery is sent
  again on the next pass instead of being lost. Files are replaced atomically.
- A failing job (not signed in, site layout changed) is logged with OpenCLI's error code
  and hint, and the other jobs still run. The exit code is 1 if any job failed, for
  schedulers that alert on it.
- Delivery is retried twice with backoff and sent in batches of 25.
- `--every` won't go below 5 minutes, to stay polite to the sites.

## Scheduling

**Windows Task Scheduler**

```powershell
schtasks /Create /SC MINUTE /MO 30 /TN "Competitor collector" ^
  /TR "cmd /c cd /d C:\competitor-watch\rpa-collector && node collector.mjs >> collector.log 2>&1"
```

Set `N8N_WEBHOOK_URL` and `RPA_WEBHOOK_SECRET` as user environment variables first. It has
to run as the signed-in user, because OpenCLI uses that user's Chrome.

**cron (Linux/macOS)**

```cron
*/30 * * * * cd /opt/competitor-watch/rpa-collector && N8N_WEBHOOK_URL=… RPA_WEBHOOK_SECRET=… node collector.mjs >> collector.log 2>&1
```

## Tests

```bash
npm test
```

They cover OpenCLI's output envelope and errors, field mapping, change thresholds, signing,
retries, the save-only-after-delivery rule, and that workflow 01's own verification code
accepts what the collector sends.

Only use OpenCLI on sites and accounts where automated access is allowed by their terms.
