// Bridge between the UI and the main process. API keys and the n8n secret never
// enter the renderer: they are saved, read and used in main.js.
const { contextBridge, ipcRenderer } = require("electron");

// Errors thrown in main arrive as "Error invoking remote method 'x': Error: msg".
const call = async (channel, ...args) => {
  try {
    return await ipcRenderer.invoke(channel, ...args);
  } catch (err) {
    throw new Error(String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
  }
};

contextBridge.exposeInMainWorld("svlynnaDesktop", {
  status: () => call("status"),
  saveKey: (key) => call("key:save", key),
  clearKey: () => call("key:clear"),
  saveN8n: (cfg) => call("n8n:save", cfg),
  clearSnapshots: () => call("snapshots:clear"),
  checkWatch: (req) => call("watch:check", req),
});
