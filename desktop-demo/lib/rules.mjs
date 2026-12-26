// Offline classifier for demo mode: the same output shape as Claude's
// (CLASSIFY_SCHEMA), decided by simple rules. Labelled "rules" in the UI.

const NOISE = /^(©|copyright|\d+ (people|viewers)|updated|last updated|cookie|accept all|\d{1,2}:\d{2})/i;
const PROMO = /\b(sale|% off|discount|coupon|promo|code [A-Z0-9]{3,}|free shipping|deal|black friday|bundle)\b/i;
const POLICY = /\b(returns?|refunds?|warranty|shipping policy|delivery time|terms|days to return)\b/i;
const NEWPROD = /\b(new|introducing|now available|just launched|launch)\b/i;

export function classifyByRules(change) {
  const { old_price: o, new_price: n, currency = null, old_stock, new_stock } = change;
  const added = String(change.added || ""), removed = String(change.removed || "");
  const name = change.title || "Page";
  const pct = o && n ? Math.round(((n - o) / o) * 1000) / 10 : null;
  const out = (category, importance, headline, summary, recommended_action, prices = true) => ({
    category, old_price: prices ? o ?? null : null, new_price: prices ? n ?? null : null, currency: prices ? currency : null,
    importance, headline, summary, recommended_action,
  });
  if (old_stock === true && new_stock === false) return out("out_of_stock", 5, `${name} is out of stock`, `${name} changed from in stock to out of stock.`, "Push our equivalent product in ads while they are out.");
  if (old_stock === false && new_stock === true) return out("back_in_stock", 4, `${name} is back in stock`, `${name} is available again.`, "Check whether our price still beats theirs.");
  if (pct != null && pct < 0) return out("price_drop", Math.abs(pct) >= 10 ? 5 : Math.abs(pct) >= 5 ? 4 : 3, `${name} cut its price ${Math.abs(pct)}%`, `Price moved from ${o} to ${n} ${currency || ""}.`.trim(), Math.abs(pct) >= 5 ? "Review our price on the matching product today." : "Note it; no action unless it drops further.");
  if (pct != null && pct > 0) return out("price_increase", pct >= 5 ? 4 : 3, `${name} raised its price ${pct}%`, `Price moved from ${o} to ${n} ${currency || ""}.`.trim(), "Hold our price; consider highlighting the gap in ads.");
  const lines = added.split("\n").filter((l) => l && !NOISE.test(l));
  if (!lines.length && removed.split("\n").every((l) => !l || NOISE.test(l))) return out("noise", 1, `${name}: minor page noise`, "Only counters, dates or banners changed.", "None", false);
  if (lines.some((l) => PROMO.test(l))) return out("promotion", 4, `${name} started a promotion`, lines.find((l) => PROMO.test(l)).slice(0, 200), "Decide whether to match the promotion this week.", false);
  if (lines.some((l) => POLICY.test(l))) return out("policy_change", 3, `${name} changed a policy`, lines.find((l) => POLICY.test(l)).slice(0, 200), "Compare with our policy and update the FAQ if we now look worse.", false);
  if (lines.some((l) => NEWPROD.test(l))) return out("new_product", 4, `${name} announced something new`, lines.find((l) => NEWPROD.test(l)).slice(0, 200), "Have product review the new listing.", false);
  return out("content_update", 2, `${name} updated its page`, `${lines.length} line(s) added or changed.`, "None", false);
}

/** Workflow 01's "Decide routing" step: recompute % change, clamp importance, pick channels. */
export function decideRouting(ai, { slackMin = 3, emailMin = 4 } = {}) {
  const pct = ai.old_price && ai.new_price ? Math.round(((ai.new_price - ai.old_price) / ai.old_price) * 1000) / 10 : null;
  const importance = Math.min(5, Math.max(1, Math.round(Number(ai.importance) || 1)));
  return { pct_change: pct, importance, sheet: true, slack: importance >= slackMin, email: importance >= emailMin };
}
