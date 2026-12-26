// Live mode: classify one change with Claude, using the same model, prompt and
// schema as n8n workflow 01 (shared.mjs is copied from n8n-workflows/_src).
import { CLAUDE_MODEL, CLASSIFY_SCHEMA, CLASSIFY_SYSTEM, classifyPrompt } from "./shared.mjs";

export async function classifyWithClaude(client, change, Anthropic) {
  let res;
  try {
    res = await client.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: 1024,
      system: CLASSIFY_SYSTEM,
      output_config: { format: { type: "json_schema", schema: CLASSIFY_SCHEMA } },
      messages: [{ role: "user", content: classifyPrompt(change) }],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new Error("The API key was rejected. Check it in Settings.");
    if (err instanceof Anthropic.RateLimitError) throw new Error("Too many requests to Claude. Try again in a minute.");
    if (err instanceof Anthropic.APIConnectionError) throw new Error("Couldn't reach the Claude API. Check the internet connection.");
    if (err instanceof Anthropic.APIError) throw new Error(`Claude API error ${err.status}: ${err.message}`);
    throw err;
  }
  if (res.stop_reason === "refusal") throw new Error("Claude declined to classify this change.");
  if (res.stop_reason === "max_tokens") throw new Error("Claude's answer was cut off. Try again.");
  const block = res.content.find((b) => b.type === "text");
  if (!block) throw new Error("Claude returned no answer.");
  return JSON.parse(block.text);
}
