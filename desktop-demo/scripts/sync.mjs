// Copy the modules the desktop app shares with the rest of the repo, so the app
// classifies and signs exactly like the n8n workflows and the RPA collector.
import { copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
for (const [from, to] of [
  ["n8n-workflows/_src/shared.mjs", "lib/shared.mjs"],
  ["rpa-collector/lib/notify.mjs", "lib/notify.mjs"],
]) {
  copyFileSync(join(root, from), join(here, "..", to));
  console.log(`synced ${to}`);
}
