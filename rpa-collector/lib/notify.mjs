// Post change events to the n8n "web change" webhook, signed so n8n can trust them:
//   X-Svlynna-Signature: t=<unix>,v1=HMAC-SHA256(secret, "<t>.<raw body>")
import { createHmac } from "node:crypto";

export function sign(raw, secret, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`;
}

export async function postEvents(url, secret, events, { fetchImpl = fetch, batch = 25, retries = 2 } = {}) {
  if (!url) throw new Error("Set N8N_WEBHOOK_URL (or webhook.url in the config).");
  if (!secret) throw new Error("Set RPA_WEBHOOK_SECRET so n8n can verify the events.");
  let sent = 0;
  for (let i = 0; i < events.length; i += batch) {
    const raw = JSON.stringify({ sent_at: new Date().toISOString(), events: events.slice(i, i + batch) });
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Svlynna-Signature": sign(raw, secret) },
          body: raw,
        });
        if (!res.ok) throw new Error(`n8n answered ${res.status}`);
        break;
      } catch (e) {
        if (attempt >= retries) throw e;
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      }
    }
    sent += Math.min(batch, events.length - i);
  }
  return sent;
}
