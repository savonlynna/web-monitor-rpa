// Pull what a competitor page says about a product out of its HTML:
// title, price, currency, stock, and the readable text (for diffs).

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export const decode = (s) =>
  String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
    e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()] ?? m);

const SYMBOLS = { "$": "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₫": "VND", "₹": "INR" };

export function parsePrice(v) {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : null;
  let s = String(v).replace(/[^\d.,]/g, "");
  if (!s) return null;
  // "1.299,00" (EU) vs "1,299.00" (US): the last separator is the decimal one if 1–2 digits follow it.
  const last = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  if (last >= 0 && s.length - last - 1 <= 2) s = s.slice(0, last).replace(/[.,]/g, "") + "." + s.slice(last + 1);
  else s = s.replace(/[.,]/g, "");
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function* jsonLd(html) {
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try { data = JSON.parse(m[1].trim()); } catch { continue; }
    const stack = [data];
    while (stack.length) {
      const x = stack.pop();
      if (Array.isArray(x)) stack.push(...x);
      else if (x && typeof x === "object") {
        yield x;
        if (x["@graph"]) stack.push(x["@graph"]);
      }
    }
  }
}

const meta = (html, key) => {
  const re = new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${key}["'][^>]*>`, "i");
  const tag = html.match(re)?.[0];
  return tag ? decode(tag.match(/content=["']([^"']*)["']/i)?.[1] ?? "") || null : null;
};

export function htmlToText(html, max = 20000) {
  const text = decode(
    html
      .replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/header|\/footer)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  );
  return text.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n").slice(0, max);
}

export function extractPage(html) {
  html = String(html || "");
  let title = null, price = null, currency = null, in_stock = null;
  for (const node of jsonLd(html)) {
    const type = [].concat(node["@type"] || []).join(" ");
    if (!/Product/i.test(type)) continue;
    title ??= node.name ? String(node.name) : null;
    const offers = [].concat(node.offers || []).flatMap((o) => (o && o.offers ? [].concat(o.offers) : [o]));
    for (const o of offers) {
      if (!o) continue;
      price ??= parsePrice(o.price ?? o.lowPrice);
      currency ??= o.priceCurrency || null;
      if (in_stock == null && o.availability) in_stock = /InStock|LimitedAvailability|PreOrder/i.test(o.availability) ? true : /OutOfStock|SoldOut|Discontinued/i.test(o.availability) ? false : null;
    }
  }
  price ??= parsePrice(meta(html, "product:price:amount") ?? meta(html, "og:price:amount") ?? meta(html, "price"));
  currency ??= meta(html, "product:price:currency") ?? meta(html, "og:price:currency") ?? meta(html, "priceCurrency");
  title ??= meta(html, "og:title") ?? (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ? decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)[1]).replace(/\s+/g, " ").trim() : null);
  const text = htmlToText(html);
  if (price == null) {
    // Last resort: the first price-looking string on the page. Marked so the UI can say it was a guess.
    const m = text.match(/([$€£₹])\s?(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?)/);
    if (m) return { title, price: parsePrice(m[2]), currency: currency || SYMBOLS[m[1]], in_stock, text, price_source: "text" };
  }
  return { title, price, currency: currency ? String(currency).toUpperCase() : null, in_stock, text, price_source: price != null ? "structured" : null };
}
