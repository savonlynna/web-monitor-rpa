// Run an OpenCLI command and return its `data`. OpenCLI prints one JSON envelope
// on stdout: { ok: true, data } or { ok: false, error: { code, message, hint } }.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";

export class OpenCliError extends Error {
  constructor(message, { code = "OPENCLI_FAILED", hint = "" } = {}) {
    super(message);
    this.code = code;
    this.hint = hint;
  }
}

/**
 * Work out how to start OpenCLI without a shell.
 * - OPENCLI_BIN may point at the CLI's main.js (run with this Node) or an executable.
 * - On Windows the npm shim is a .cmd file, which can't be spawned without a shell,
 *   so find the package's dist/src/main.js next to it and run that with Node.
 */
export function resolveOpenCli({ env = process.env, platform = process.platform, where = whereCmd } = {}) {
  const explicit = env.OPENCLI_BIN;
  if (explicit) return explicit.endsWith(".js") ? { file: process.execPath, pre: [explicit] } : { file: explicit, pre: [] };
  if (platform === "win32") {
    const shim = where("opencli.cmd");
    if (shim) {
      const main = join(dirname(shim), "node_modules", "@jackwener", "opencli", "dist", "src", "main.js");
      if (existsSync(main)) return { file: process.execPath, pre: [main] };
    }
    throw new OpenCliError("OpenCLI not found. Install it with `npm i -g @jackwener/opencli` or set OPENCLI_BIN to its dist/src/main.js.", { code: "OPENCLI_MISSING" });
  }
  return { file: "opencli", pre: [] };
}

function whereCmd(name) {
  try {
    return execFileSync("where", [name], { encoding: "utf8", windowsHide: true }).split(/\r?\n/)[0].trim() || null;
  } catch {
    return null;
  }
}

/** Parse OpenCLI stdout into data, or throw with its error code and hint. */
export function parseEnvelope(stdout) {
  const text = String(stdout || "").trim();
  const line = text.split(/\r?\n/).reverse().find((l) => l.trim().startsWith("{")) || text;
  let env;
  try {
    env = JSON.parse(line);
  } catch {
    throw new OpenCliError(`OpenCLI did not print JSON: ${text.slice(0, 200)}`, { code: "BAD_OUTPUT" });
  }
  if (env && env.ok === true) return env.data;
  const e = (env && env.error) || {};
  throw new OpenCliError(e.message || "OpenCLI reported an error", { code: e.code || "OPENCLI_FAILED", hint: e.hint || env?.hint || "" });
}

export function makeRunner({ resolve = resolveOpenCli, exec = execFile, timeoutMs = 120_000 } = {}) {
  let cmd;
  return (args) =>
    new Promise((ok, fail) => {
      try {
        cmd ??= resolve();
      } catch (e) {
        return fail(e);
      }
      exec(cmd.file, [...cmd.pre, ...args, "-f", "json"], { timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
        // Failures still print an envelope on stdout with a nonzero exit code.
        if (stdout && String(stdout).trim()) {
          try {
            return ok(parseEnvelope(stdout));
          } catch (e) {
            return fail(e);
          }
        }
        fail(new OpenCliError(err ? err.message : "OpenCLI printed nothing", { code: err?.killed ? "TIMEOUT" : "OPENCLI_FAILED" }));
      });
    });
}
