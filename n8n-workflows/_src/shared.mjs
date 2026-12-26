// Shared by the n8n workflows (build-workflows.mjs) and the desktop demo, so
// both classify changes with exactly the same model, prompt and schema.

export const CLAUDE_MODEL = "claude-haiku-5-5";

const nullable = (type) => ({ anyOf: [{ type }, { type: "null" }] });
export const CLASSIFY_SCHEMA = {
  type: "object",
  properties: {
    category: {
      type: "string",
      enum: ["price_drop", "price_increase", "back_in_stock", "out_of_stock", "new_product", "promotion", "content_update", "policy_change", "noise"],
    },
    old_price: nullable("number"),
    new_price: nullable("number"),
    currency: nullable("string"),
    importance: { type: "integer", description: "1 = ignore, 3 = worth knowing today, 5 = act now" },
    headline: { type: "string", description: "Max 12 words, starts with the competitor or product" },
    summary: { type: "string", description: "One or two sentences, facts only" },
    recommended_action: { type: "string", description: "One concrete next step for our team, or 'None'" },
  },
  required: ["category", "old_price", "new_price", "currency", "importance", "headline", "summary", "recommended_action"],
  additionalProperties: false,
};

export const CLASSIFY_SYSTEM = `You are a competitive-intelligence analyst. You get one detected change on a competitor's web page: the lines removed and the lines added, and sometimes a summary from the monitoring tool.
Classify the change and extract prices when the change is about price (numbers only, no currency symbols; currency as a 3-letter code).
Importance: 5 = a price cut or stock change on a key product that needs a response today; 4 = a notable price move (5% or more), new product or promotion; 3 = worth knowing; 2 = minor wording or layout; 1 = noise (dates, counters, cookie banners, rotating ads).
Use only what the change shows. Do not guess prices that are not in the text.`;

/** The user message for one change. Mirrors the expression in workflow 01's Claude node. */
export function classifyPrompt(c) {
  return `Page: ${c.title} (${c.url})\nGroup: ${c.tag || "none"}\nSource: ${c.source}\n\nRemoved:\n${c.removed || "(nothing)"}\n\nAdded:\n${c.added || "(nothing)"}` +
    (c.llm_summary ? `\n\nMonitor summary: ${c.llm_summary}` : "");
}
