// svlynna Competitor Watch: desktop demo (Electron main process).
//
// Demo mode shows sample data and classifies your own checks with offline rules.
// Live mode uses your Anthropic key, encrypted with the OS keychain (safeStorage)
// and only ever read here, to classify changes with Claude. Checking a page and
// forwarding changes to n8n happen here too, so the UI never holds a secret.

const { app, BrowserWindow, ipcMain, safeStorage, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");

const lib = (name) => import(pathToFileURL(path.join(__dirname, "lib", name)).toString());
const dataPath = (...p) => path.join(app.getPath("userData"), ...p);
const KEY_FILE = () => dataPath("anthropic-key.bin");
const SECRET_FILE = () => dataPath("n8n-secret.bin");
const SETTINGS_FILE = () => dataPath("settings.json");

function readSecret(file) {
  try {
    return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(fs.readFileSync(file)) : null;
  } catch {
    return null;
  }
}
function saveSecret(file, value, what) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`Paste ${what} first.`);
  if (!safeStorage.isEncryptionAvailable()) throw new Error("This computer has no secure key storage, so secrets can't be saved.");
  fs.writeFileSync(file, safeStorage.encryptString(value.trim()));
  return true;
}
const readSettings = () => { try { return JSON.parse(fs.readFileSync(SETTINGS_FILE(), "utf8")); } catch { return {}; } };
const writeSettings = (s) => fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(s, null, 1));

// One stored snapshot per watched URL.
const snapFile = (url) => dataPath("snapshots", crypto.createHash("sha256").update(url).digest("hex").slice(0, 32) + ".json");
const readSnap = (url) => { try { return JSON.parse(fs.readFileSync(snapFile(url), "utf8")); } catch { return null; } };
function writeSnap(url, snap) {
  fs.mkdirSync(dataPath("snapshots"), { recursive: true });
  fs.writeFileSync(snapFile(url), JSON.stringify(snap));
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1060,
    minHeight: 680,
    backgroundColor: "#E9ECEE",
    title: "svlynna Competitor Watch (demo)",
    icon: path.join(__dirname, "assets", "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  if (process.env.SVLYNNA_SCREENSHOTS) win.webContents.once("did-finish-load", () => captureAll(win, process.env.SVLYNNA_SCREENSHOTS));
}

// SVLYNNA_SCREENSHOTS=<dir>: walk through the app, save screenshots, quit.
async function captureAll(win, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code).catch((err) => { throw new Error(`${err.message}\n  in: ${code.slice(0, 160)}`); });
  win.webContents.on("console-message", (e) => { if (e.level === "error" || e.level === "warning") console.error("[renderer]", e.message); });
  const shot = async (name) => { await wait(700); fs.writeFileSync(path.join(dir, name + ".png"), (await win.webContents.capturePage()).toPNG()); };
  try {
    await js(`localStorage.clear(); CW.reset(); true`);
    await wait(800);
    await js(`CW.go("overview")`); await shot("1-overview");
    await js(`CW.go("changes")`); await shot("2-change-feed");
    await js(`CW.openChange(CW.sample.changes.find(c => c.ai.category === "policy_change").id)`); await shot("3-change-policy");
    await js(`CW.openChange(CW.sample.changes.find(c => c.source === "opencli").id)`); await shot("4-change-from-rpa");
    await js(`CW.go("watches")`); await shot("5-watches");
    // A real check of a public practice-scraping site (books.toscrape.com).
    await js(`CW.addWatch({ url: "https://books.toscrape.com/catalogue/a-light-in-the-attic_1000/index.html", title: "A Light in the Attic", competitor: "Books to Scrape" })`);
    await js(`CW.checkWatch(CW.state.watches.at(-1).id)`);
    await wait(6000);
    await js(`document.querySelector(".result-row").scrollIntoView({ block: "center" })`);
    await shot("6-real-page-check");
    // Second check: the page is compared with the snapshot from the first.
    await js(`CW.checkWatch(CW.state.watches.at(-1).id)`);
    await wait(6000);
    await js(`document.querySelector(".result-row").scrollIntoView({ block: "center" })`);
    await shot("6b-second-check");
    await js(`CW.showStep("ch-101", 4)`); await shot("7-automation-claude-step");
    await js(`CW.showStep("ch-106", 2)`); await shot("7b-automation-rpa-signature");
    await js(`CW.go("settings")`); await shot("8-settings");
    await js(`CW.go("about")`); await shot("9-about");
  } catch (err) {
    console.error("Screenshot run failed:", err);
    process.exitCode = 1;
  }
  app.quit();
}

ipcMain.handle("status", () => {
  const s = readSettings();
  return {
    hasKey: !!readSecret(KEY_FILE()),
    canEncrypt: safeStorage.isEncryptionAvailable(),
    model: "claude-haiku-5-5",
    n8nUrl: s.n8nUrl || "",
    hasN8nSecret: !!readSecret(SECRET_FILE()),
    version: app.getVersion(),
  };
});
ipcMain.handle("key:save", (_e, key) => saveSecret(KEY_FILE(), key, "an API key"));
ipcMain.handle("key:clear", () => { fs.rmSync(KEY_FILE(), { force: true }); return true; });
ipcMain.handle("n8n:save", async (_e, { url, secret }) => {
  const { checkUrl } = await lib("net-guard.mjs");
  const s = readSettings();
  if (url) checkUrl(url); // n8n may well be on localhost or the LAN; only the format is checked
  s.n8nUrl = url ? String(url).trim() : "";
  writeSettings(s);
  if (secret) saveSecret(SECRET_FILE(), secret, "the webhook secret");
  if (!url) fs.rmSync(SECRET_FILE(), { force: true });
  return true;
});
ipcMain.handle("snapshots:clear", () => { fs.rmSync(dataPath("snapshots"), { recursive: true, force: true }); return true; });

// Check one page: fetch, extract, compare with the last snapshot, classify, forward.
ipcMain.handle("watch:check", async (_e, { url, title, competitor, mode, thresholds }) => {
  const [{ fetchPage }, { extractPage }, { compareSnapshots }, { classifyByRules, decideRouting }] =
    await Promise.all([lib("net-guard.mjs"), lib("extract.mjs"), lib("diff.mjs"), lib("rules.mjs")]);
  const apiKey = mode === "live" ? readSecret(KEY_FILE()) : null;
  if (mode === "live" && !apiKey) throw new Error("Live mode needs your Anthropic key. Add it in Settings, or switch to demo mode.");

  const page = await fetchPage(url);
  const snap = { ...extractPage(page.html), checked_at: new Date().toISOString(), final_url: page.url };
  const prev = readSnap(url);
  const found = compareSnapshots(prev, snap);
  const summary = { title: snap.title, price: snap.price, currency: snap.currency, in_stock: snap.in_stock, price_source: snap.price_source, text_chars: snap.text.length, lines: snap.text.split("\n").length };

  if (!prev || !found) {
    writeSnap(url, snap);
    return { status: prev ? "unchanged" : "baseline", page: summary, previous_check: prev?.checked_at || null };
  }

  const change = { source: "desktop", title: title || snap.title || url, url, tag: competitor || "", llm_summary: "", ...found };
  let ai, classified_by;
  if (apiKey) {
    const Anthropic = require("@anthropic-ai/sdk");
    const { classifyWithClaude } = await lib("claude.mjs");
    ai = await classifyWithClaude(new Anthropic({ apiKey, timeout: 60_000 }), change, Anthropic);
    classified_by = "claude";
  } else {
    ai = classifyByRules(change);
    classified_by = "rules";
  }
  const route = decideRouting(ai, thresholds);
  writeSnap(url, snap); // the new snapshot is the baseline for the next check

  let n8n = { status: "off" };
  const s = readSettings(), secret = readSecret(SECRET_FILE());
  if (s.n8nUrl && secret) {
    const { postEvents } = await lib("notify.mjs");
    const events = [];
    if (found.old_price !== found.new_price && found.old_price != null) events.push({ field: "price", old: found.old_price, new: found.new_price });
    if (found.old_stock !== found.new_stock && found.old_stock != null) events.push({ field: "in_stock", old: found.old_stock, new: found.new_stock });
    if (!events.length) events.push({ field: "content", old: found.removed.slice(0, 1500), new: found.added.slice(0, 1500) });
    try {
      await postEvents(s.n8nUrl, secret, events.map((e) => ({ job: "desktop", label: competitor || "Desktop check", item_id: url, title: change.title, url, currency: found.currency, ...e })), { retries: 1 });
      n8n = { status: "sent", events: events.length };
    } catch (err) {
      n8n = { status: "error", message: err.message };
    }
  }
  return { status: "changed", page: summary, previous_check: prev.checked_at, change, ai, classified_by, route, n8n };
});

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
