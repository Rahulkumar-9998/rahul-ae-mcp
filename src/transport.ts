import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import {
  AGENT_BUSY_MAX_MS,
  AGENT_DIR,
  AGENT_FRESH_MS,
  DEFAULT_TIMEOUT_MS,
  DISPATCHER_PATH,
  POLL_INTERVAL_MS,
  RUNTIME_DIR,
  resolveAfterFx,
} from "./config.js";
import type { ErrorInfo } from "./errors.js";

const execFileP = promisify(execFile);

export interface ExecRequest {
  kind: "op" | "eval";
  op?: string;
  args?: unknown;
  code?: string;
  label?: string;
  /** Wrap in one undo group (default true). */
  undo?: boolean;
  /** Suppress AE modal alerts (default true). */
  suppress?: boolean;
  timeoutMs?: number;
}

export interface ExecResult {
  ok: boolean;
  result: unknown;
  error: ErrorInfo | null;
  logs: string[];
  durationMs: number;
  via: "agent" | "push";
}

export interface TransportStatus {
  mode: "agent" | "push" | "unavailable";
  aeRunning: boolean;
  agent: { alive: boolean; busy: boolean; ageMs: number | null; aeVersion?: string; project?: string | null };
  exe: string | null;
  mailbox: string;
}

interface Heartbeat {
  ts: number;
  busy: boolean;
  version?: string;
  project?: string | null;
}

export async function isAeRunning(): Promise<boolean> {
  try {
    if (process.platform === "win32") {
      const { stdout } = await execFileP("tasklist", ["/FI", "IMAGENAME eq AfterFX.exe", "/NH", "/FO", "CSV"], { windowsHide: true });
      return stdout.toLowerCase().includes("afterfx.exe");
    }
    if (process.platform === "darwin") {
      await execFileP("pgrep", ["-f", "Adobe After Effects"]);
      return true;
    }
  } catch {
    /* tasklist/pgrep exit non-zero when nothing matches */
  }
  return false;
}

async function readHeartbeat(): Promise<{ hb: Heartbeat; ageMs: number } | null> {
  try {
    const hb = JSON.parse(await fs.readFile(path.join(AGENT_DIR, "heartbeat.json"), "utf8")) as Heartbeat;
    return { hb, ageMs: Date.now() - hb.ts };
  } catch {
    return null;
  }
}

function agentAlive(h: { hb: Heartbeat; ageMs: number } | null): boolean {
  if (!h) return false;
  return h.hb.busy ? h.ageMs < AGENT_BUSY_MAX_MS : h.ageMs < AGENT_FRESH_MS;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Transport {
  private chain: Promise<unknown> = Promise.resolve();

  /** Calls are serialized: AE runs one script at a time, and ordering matters for undo history. */
  execute(req: ExecRequest): Promise<ExecResult> {
    const run = this.chain.then(() => this.run(req));
    this.chain = run.catch(() => undefined);
    return run;
  }

  async status(): Promise<TransportStatus> {
    const [running, h] = await Promise.all([isAeRunning(), readHeartbeat()]);
    const alive = agentAlive(h);
    const exe = resolveAfterFx();
    return {
      mode: alive ? "agent" : exe ? "push" : "unavailable",
      aeRunning: running,
      agent: {
        alive,
        busy: h?.hb.busy ?? false,
        ageMs: h ? h.ageMs : null,
        aeVersion: h?.hb.version,
        project: h?.hb.project,
      },
      exe,
      mailbox: RUNTIME_DIR,
    };
  }

  private fail(code: string, message: string, via: "agent" | "push", t0: number, extra: Partial<ErrorInfo> = {}): ExecResult {
    return {
      ok: false,
      result: null,
      error: { code, message, retryable: code === "TIMEOUT" || code === "TRANSPORT", ...extra },
      logs: [],
      durationMs: Date.now() - t0,
      via,
    };
  }

  private async run(req: ExecRequest): Promise<ExecResult> {
    const t0 = Date.now();
    const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    try {
      await fs.mkdir(AGENT_DIR, { recursive: true, mode: 0o700 });
    } catch (e) {
      return this.fail("TRANSPORT", `cannot create mailbox ${AGENT_DIR}: ${(e as Error).message}`, "push", t0);
    }

    const hb = await readHeartbeat();
    const useAgent = agentAlive(hb);
    const via = useAgent ? "agent" : "push";
    let exe: string | null = null;

    if (!useAgent) {
      if (!(await isAeRunning())) {
        return this.fail("AE_NOT_RUNNING", "After Effects is not running", via, t0, {
          hint: "Start After Effects and open your project, then retry. (Run `ae-mcp install-agent` once for faster, more reliable calls.)",
        });
      }
      exe = resolveAfterFx();
      if (!exe) {
        return this.fail("AE_NOT_FOUND", "AfterFX.exe not found", via, t0, {
          hint: "Set AE_MCP_EXE to the full path of AfterFX.exe, or install the resident agent (`ae-mcp install-agent`).",
        });
      }
    }

    const dir = useAgent ? AGENT_DIR : RUNTIME_DIR;
    const id = randomUUID();
    const reqPath = path.join(dir, `request-${id}.json`);
    const resPath = path.join(dir, `response-${id}.json`);
    const body = {
      kind: req.kind,
      op: req.op,
      args: req.args ?? {},
      code: req.code,
      label: req.label,
      undo: req.undo !== false,
      suppress: req.suppress !== false,
    };

    try {
      // Write under a temp name and rename so AE never reads a half-written request.
      await fs.writeFile(`${reqPath}.tmp`, JSON.stringify(body), "utf8");
      await fs.rename(`${reqPath}.tmp`, reqPath);
    } catch (e) {
      return this.fail("TRANSPORT", `cannot write request: ${(e as Error).message}`, via, t0);
    }

    if (!useAgent && exe) {
      try {
        const child = spawn(exe, ["-r", DISPATCHER_PATH], { detached: true, stdio: "ignore", windowsHide: true });
        child.on("error", () => undefined);
        child.unref();
      } catch (e) {
        await fs.rm(reqPath, { force: true });
        return this.fail("TRANSPORT", `cannot launch AfterFX.exe: ${(e as Error).message}`, via, t0);
      }
    }

    // Poll for our own response.
    const deadline = t0 + timeoutMs;
    while (Date.now() < deadline) {
      let text: string | null = null;
      try {
        text = await fs.readFile(resPath, "utf8");
      } catch {
        /* not there yet */
      }
      if (text !== null) {
        await fs.rm(resPath, { force: true });
        try {
          const r = JSON.parse(text) as { ok: boolean; result: unknown; error: ErrorInfo | null; logs?: string[] };
          return { ok: r.ok, result: r.result, error: r.error, logs: r.logs ?? [], durationMs: Date.now() - t0, via };
        } catch {
          return this.fail("DISPATCH", "unreadable response from After Effects", via, t0);
        }
      }
      await sleep(POLL_INTERVAL_MS);
    }

    // Timed out. If AE never picked the request up, withdraw it so it cannot run later.
    let consumed = true;
    try {
      await fs.rm(reqPath);
      consumed = false;
    } catch {
      /* already consumed by AE */
    }
    return this.fail(
      "TIMEOUT",
      consumed
        ? `After Effects started the call but did not finish within ${timeoutMs} ms; it may still be running`
        : `After Effects did not pick up the request within ${timeoutMs} ms (request withdrawn)`,
      via,
      t0,
      {
        hint: "Check for a modal dialog in After Effects (often hidden behind the main window), that a script is not already running, and that 'Allow Scripts to Write Files and Access Network' is on. Raise timeoutMs for long operations such as render.start.",
      },
    );
  }
}
