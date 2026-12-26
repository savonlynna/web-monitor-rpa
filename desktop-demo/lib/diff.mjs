// What changed between two snapshots of a page, as removed/added lines
// (the same shape changedetection.io sends to workflow 01).

export function diffLines(oldText, newText, maxLines = 40) {
  const a = String(oldText || "").split("\n"), b = String(newText || "").split("\n");
  const inA = new Set(a), inB = new Set(b);
  const removed = a.filter((l) => l && !inB.has(l));
  const added = b.filter((l) => l && !inA.has(l));
  const cap = (xs) => (xs.length > maxLines ? [...xs.slice(0, maxLines), `… ${xs.length - maxLines} more lines`] : xs);
  return { removed: cap(removed).join("\n"), added: cap(added).join("\n"), changed: removed.length + added.length > 0 };
}

/** Compare two extracted snapshots; returns null when nothing changed. */
export function compareSnapshots(prev, curr) {
  if (!prev) return null;
  const lines = diffLines(prev.text, curr.text);
  const priceMoved = prev.price != null && curr.price != null && prev.price !== curr.price;
  const stockMoved = prev.in_stock != null && curr.in_stock != null && prev.in_stock !== curr.in_stock;
  if (!lines.changed && !priceMoved && !stockMoved) return null;
  const extraR = [], extraA = [];
  if (priceMoved) { extraR.push(`price: ${prev.price} ${prev.currency || ""}`.trim()); extraA.push(`price: ${curr.price} ${curr.currency || ""}`.trim()); }
  if (stockMoved) { extraR.push(`stock: ${prev.in_stock ? "in stock" : "out of stock"}`); extraA.push(`stock: ${curr.in_stock ? "in stock" : "out of stock"}`); }
  return {
    removed: [...extraR, lines.removed].filter(Boolean).join("\n"),
    added: [...extraA, lines.added].filter(Boolean).join("\n"),
    old_price: prev.price, new_price: curr.price, currency: curr.currency || prev.currency,
    old_stock: prev.in_stock, new_stock: curr.in_stock,
  };
}
