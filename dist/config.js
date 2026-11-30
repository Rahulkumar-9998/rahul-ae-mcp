import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
/** Root of the shared mailbox. ExtendScript derives the same path from Folder.temp, so it is not configurable. */
export const MAILBOX_ROOT = path.join(os.tmpdir(), "ae-mcp");
export const RUNTIME_DIR = path.join(MAILBOX_ROOT, "runtime");
export const AGENT_DIR = path.join(RUNTIME_DIR, "agent");
export const FRAMES_DIR = path.join(MAILBOX_ROOT, "frames");
export const JSX_DIR = fileURLToPath(new URL("../jsx", import.meta.url));
export const DISPATCHER_PATH = path.join(JSX_DIR, "dispatcher.jsx");
export const AGENT_PATH = path.join(JSX_DIR, "agent.jsx");
export const POLL_INTERVAL_MS = 75;
export const DEFAULT_TIMEOUT_MS = 60_000;
export const AGENT_FRESH_MS = 5_000;
export const AGENT_BUSY_MAX_MS = 6 * 60 * 60 * 1000;
const YEARS = [2025, 2026, 2024];
/** Find AfterFX.exe (Windows). AE_MCP_EXE wins; otherwise 2025 -> 2026 -> 2024. */
export function resolveAfterFx() {
    const fromEnv = process.env.AE_MCP_EXE?.trim();
    if (fromEnv)
        return existsSync(fromEnv) ? fromEnv : null;
    if (process.platform !== "win32")
        return null;
    const pf = process.env["ProgramFiles"] ?? "C:\\Program Files";
    for (const y of YEARS) {
        const p = path.join(pf, "Adobe", `Adobe After Effects ${y}`, "Support Files", "AfterFX.exe");
        if (existsSync(p))
            return p;
    }
    return null;
}
/** True when `p` is inside the mailbox: tools refuse to write there, so nothing can feed the dispatcher its own input. */
export function insideMailbox(p) {
    const rel = path.relative(RUNTIME_DIR, path.resolve(p));
    return !rel.startsWith("..") && !path.isAbsolute(rel);
}
//# sourceMappingURL=config.js.map