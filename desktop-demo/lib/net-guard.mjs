// Fetch a public web page safely: http(s) only, no private/loopback targets
// (checked again after every redirect), bounded time and size.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export function isPrivateAddress(ip) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return isPrivateAddress(v.slice(7));
  return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || /^fe[89ab]/.test(v) || v.startsWith("ff");
}

export function checkUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { throw new Error("That isn't a web address. Paste the full link, starting with https://"); }
  if (!/^https?:$/.test(u.protocol)) throw new Error("Only http and https pages can be watched.");
  if (u.username || u.password) throw new Error("Remove the username and password from the link.");
  return u;
}

async function assertPublic(u, resolve) {
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const addrs = isIP(host) ? [{ address: host }] : await resolve(host, { all: true }).catch(() => { throw new Error(`Couldn't find ${host}. Check the address.`); });
  if (addrs.some((a) => isPrivateAddress(a.address))) throw new Error("That address is on a private network. Only public pages can be checked.");
}

export async function fetchPage(raw, { fetchImpl = fetch, resolve = lookup, timeoutMs = 20000, maxBytes = 3_000_000 } = {}) {
  let u = checkUrl(raw);
  for (let hop = 0; hop < 5; hop++) {
    await assertPublic(u, resolve);
    const res = await fetchImpl(u, {
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "User-Agent": "Mozilla/5.0 (compatible; svlynna-competitor-watch-demo/1.0)", Accept: "text/html,application/xhtml+xml" },
    }).catch((e) => { throw new Error(e.name === "TimeoutError" ? "The page took too long to answer." : `Couldn't load the page: ${e.message}`); });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      u = checkUrl(new URL(res.headers.get("location"), u).toString());
      continue;
    }
    if (!res.ok) throw new Error(`The site answered ${res.status}${res.status === 403 || res.status === 429 ? " (it blocks automated visits; the OpenCLI collector handles sites like this)" : ""}.`);
    const reader = res.body.getReader();
    const chunks = []; let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) { reader.cancel(); throw new Error("The page is larger than 3 MB."); }
      chunks.push(value);
    }
    return { url: u.toString(), html: Buffer.concat(chunks).toString("utf8") };
  }
  throw new Error("Too many redirects.");
}
