// Turn adapter output into comparable items, and compare two snapshots.

const pick = (row, path) => (path ? String(path).split(".").reduce((v, k) => (v == null ? v : v[k]), row) : undefined);

/** Rows → { [id]: item }. `fields` maps our names to adapter field names. */
export function toItems(data, fields = {}) {
  const rows = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : Array.isArray(data?.results) ? data.results : data ? [data] : [];
  const f = { id: "asin", title: "title", url: "product_url", price: "price_value", currency: "currency", rank: "rank", in_stock: "in_stock", ...fields };
  const items = {};
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const id = pick(row, f.id) ?? pick(row, f.url);
    if (id == null || id === "") continue;
    const num = (v) => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
    const stock = pick(row, f.in_stock);
    items[String(id)] = {
      id: String(id),
      title: pick(row, f.title) ?? null,
      url: pick(row, f.url) ?? null,
      price: num(pick(row, f.price)),
      currency: pick(row, f.currency) ?? null,
      rank: num(pick(row, f.rank)),
      in_stock: typeof stock === "boolean" ? stock : stock == null ? null : String(stock).toLowerCase() === "true",
    };
  }
  return items;
}

/**
 * Events between two snapshots. A first run (no previous snapshot) only records.
 * Options: track (fields), minPricePct, minRankMove, listings (report new/gone items).
 */
export function diffSnapshots(prev, curr, { track = ["price", "in_stock"], minPricePct = 0, minRankMove = 3, listings = true } = {}) {
  if (!prev) return [];
  const events = [];
  const ev = (item, field, oldV, newV) => ({ item_id: item.id, title: item.title, url: item.url, field, old: oldV, new: newV, currency: item.currency });
  for (const [id, now] of Object.entries(curr)) {
    const before = prev[id];
    if (!before) {
      if (listings) events.push(ev(now, "listing", "absent", "listed" + (now.price != null ? ` at ${now.price}` : "")));
      continue;
    }
    for (const field of track) {
      const a = before[field], b = now[field];
      if (a == null || b == null || a === b) continue;
      if (field === "price") {
        const pct = (Math.abs(b - a) / a) * 100;
        if (pct < minPricePct) continue;
        events.push({ ...ev(now, "price", a, b), pct_change: Math.round(((b - a) / a) * 1000) / 10 });
      } else if (field === "rank") {
        if (Math.abs(b - a) >= minRankMove) events.push(ev(now, "rank", a, b));
      } else {
        events.push(ev(now, field, a, b));
      }
    }
  }
  if (listings) for (const [id, before] of Object.entries(prev)) if (!curr[id]) events.push(ev(before, "listing", "listed", "gone"));
  return events;
}
