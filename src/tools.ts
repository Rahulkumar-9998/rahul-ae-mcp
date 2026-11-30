import { promises as fs } from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { FRAMES_DIR, insideMailbox } from "./config.js";
import { errorResult, okResult } from "./errors.js";
import { allowedCategories, denyOperation, evalEnabled, readOnlyMode } from "./policy.js";
import { formatIssues, getOp, listOps, suggest, type Operation } from "./registry.js";
import type { Transport } from "./transport.js";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

type Prepared = { ok: true; op: Operation; args: Record<string, unknown> } | { ok: false; result: CallToolResult };

/** Everything that must hold before an operation may reach After Effects. */
function prepare(name: string, rawArgs: unknown, insideBatch = false): Prepared {
  const op = getOp(name);
  if (!op) {
    const hints = suggest(name);
    return {
      ok: false,
      result: errorResult("UNKNOWN_OPERATION", `unknown operation '${name}'`, {
        hint: hints.length ? `Did you mean: ${hints.join(", ")}? Use ae_catalog to list operations.` : "Use ae_catalog to list operations.",
      }),
    };
  }
  const denial = denyOperation(op);
  if (denial) return { ok: false, result: errorResult("FORBIDDEN", denial.message, { hint: denial.hint, details: { operation: name } }) };
  if (insideBatch && op.noBatch) {
    return { ok: false, result: errorResult("INVALID_ARGS", `'${name}' cannot run inside batch.run`, { hint: "Call it with its own ae_do." }) };
  }
  const parsed = op.params.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      result: errorResult("INVALID_ARGS", `invalid arguments for '${name}': ${formatIssues(parsed.error)}`, {
        hint: `ae_catalog({ operation: '${name}' }) shows the full parameter schema.`,
      }),
    };
  }
  const args = parsed.data as Record<string, unknown>;
  for (const key of op.paths ?? []) {
    const p = args[key];
    if (typeof p === "string" && insideMailbox(p)) {
      return { ok: false, result: errorResult("FORBIDDEN", `'${key}' points inside the server's mailbox`, { hint: "Choose another output location." }) };
    }
  }
  return { ok: true, op, args };
}

export async function runOperation(transport: Transport, name: string, rawArgs: unknown, timeoutMs?: number): Promise<CallToolResult> {
  const prep = prepare(name, rawArgs);
  if (!prep.ok) return prep.result;
  const { op } = prep;
  let args = prep.args;

  if (op.name === "batch.run") {
    const steps = (args.operations as { operation: string; args?: unknown }[]).map((s) => ({ s, p: prepare(s.operation, s.args, true) }));
    for (const [i, { p }] of steps.entries()) {
      if (!p.ok) return p.result.isError ? withStep(p.result, i) : p.result;
    }
    args = {
      operations: steps.map(({ p }) => (p as Extract<Prepared, { ok: true }>)).map((p) => ({ operation: p.op.name, args: p.args })),
      stopOnError: args.stopOnError,
    };
  }

  const res = await transport.execute({
    kind: op.name === "eval.run" ? "eval" : "op",
    op: op.name,
    args: op.name === "eval.run" ? (args.args ?? {}) : args,
    code: op.name === "eval.run" ? (args.code as string) : undefined,
    label: `AE MCP: ${op.name}`,
    undo: op.undo !== false,
    suppress: op.suppress !== false,
    timeoutMs: timeoutMs ?? op.timeoutMs,
  });

  if (!res.ok) {
    const e = res.error ?? { code: "JSX_THROW", message: "unknown error" };
    return errorResult(e.code, e.message, { retryable: e.retryable, hint: e.hint, details: { operation: op.name, via: res.via, logs: res.logs.length ? res.logs : undefined } });
  }
  const batchFailed = op.name === "batch.run" && (res.result as { ok?: boolean } | null)?.ok === false;
  const out = okResult({ result: res.result, logs: res.logs.length ? res.logs : undefined, ms: res.durationMs });
  return batchFailed ? { ...out, isError: true } : out;
}

function withStep(r: CallToolResult, index: number): CallToolResult {
  const first = r.content[0];
  if (first && first.type === "text") {
    const parsed = JSON.parse(first.text) as { error: Record<string, unknown> };
    parsed.error.message = `operations[${index}]: ${parsed.error.message as string}`;
    return { isError: true, content: [{ type: "text", text: JSON.stringify(parsed) }] };
  }
  return r;
}

export const INSTRUCTIONS = [
  "Controls Adobe After Effects. Workflow: ae_context first, then ae_catalog to discover operations, then ae_do to run them.",
  "Units: time in seconds, sizes/positions in pixels, colors '#RRGGBB' or [r,g,b] floats 0..1, layer indexes 1-based.",
  "Every ae_do call is ONE undo step in After Effects (a batch.run is also one). Combine related steps into one batch.run.",
  "After visual changes, call ae_render_frame to look at the result instead of assuming it is right.",
  "Property paths accept shortcuts ('position', 'opacity', ...) or arrays of names/matchNames; matchNames are language-independent.",
].join("\n");

export function registerTools(server: McpServer, transport: Transport): void {
  const readHint = { readOnlyHint: true, openWorldHint: false };

  server.registerTool(
    "ae_context",
    { title: "After Effects context", description: "Connection status plus AE version, project path, active comp and selected layers. Call first.", inputSchema: {}, annotations: readHint },
    async () => {
      const status = await transport.status();
      const policy = { readOnly: readOnlyMode(), evalEnabled: evalEnabled(), allowedCategories: allowedCategories() ? [...allowedCategories()!] : null };
      const ctx = await runOperation(transport, "context.get", {}, 15_000);
      if (ctx.isError) return { ...ctx, content: [{ type: "text", text: JSON.stringify({ ok: false, transport: status, policy, detail: JSON.parse((ctx.content[0] as { text: string }).text) }) }] };
      const body = JSON.parse((ctx.content[0] as { text: string }).text) as Record<string, unknown>;
      return okResult({ transport: status, policy, context: body.result });
    },
  );

  server.registerTool(
    "ae_catalog",
    {
      title: "Operation catalog",
      description: "List available operations for ae_do (optionally filtered), or pass 'operation' for one operation's full parameter schema.",
      inputSchema: { category: z.string().optional(), search: z.string().optional(), operation: z.string().optional() },
      annotations: readHint,
    },
    async ({ category, search, operation }) => {
      if (operation) {
        const op = getOp(operation);
        if (!op) return errorResult("UNKNOWN_OPERATION", `unknown operation '${operation}'`, { hint: suggest(operation).join(", ") || undefined });
        const schema = z.toJSONSchema(op.params) as Record<string, unknown>;
        delete schema.$schema;
        return okResult({ operation: op.name, category: op.category, summary: op.summary, readOnly: op.readOnly, denied: denyOperation(op)?.message ?? null, schema });
      }
      const q = search?.toLowerCase();
      const rows = listOps()
        .filter((op) => !denyOperation(op))
        .filter((op) => !category || op.category === category)
        .filter((op) => !q || op.name.includes(q) || op.summary.toLowerCase().includes(q))
        .map((op) => ({ name: op.name, category: op.category, readOnly: op.readOnly, summary: op.summary }));
      const categories = [...new Set(listOps().map((op) => op.category))];
      return okResult({ count: rows.length, categories, operations: rows });
    },
  );

  server.registerTool(
    "ae_do",
    {
      title: "Execute operation",
      description:
        "Run one operation from ae_catalog. Arguments are validated before After Effects is contacted. One call = one undo step. " +
        "For several steps use operation 'batch.run' with {operations:[{operation,args},...]}. " +
        "Example: ae_do({operation:'property.keyframe', args:{comp:'Main', layer:1, property:'position', keys:[{time:0,value:[100,540],ease:'easy'},{time:2,value:[1800,540],ease:'easy'}]}})",
      inputSchema: {
        operation: z.string().describe("Operation name, e.g. 'layer.add_text'."),
        args: z.record(z.string(), z.unknown()).optional().describe("Arguments for the operation."),
        timeoutMs: z.number().int().positive().optional().describe("Per-call timeout (default 60000)."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async ({ operation, args, timeoutMs }) => runOperation(transport, operation, args, timeoutMs),
  );

  // Thin, friendlier entry points for the most common jobs. They share the
  // operation's own schema, so there is exactly one definition of each.
  const shortcut = (tool: string, title: string, description: string, opName: string) => {
    const op = getOp(opName)!;
    server.registerTool(
      tool,
      { title, description, inputSchema: op.params.shape, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
      async (args) => runOperation(transport, opName, args),
    );
  };
  shortcut("ae_create_comp", "Create composition", "Create a composition (default 1920x1080, 10 s, 30 fps) and open it.", "comp.create");
  shortcut("ae_add_text", "Add text layer", "Add a text layer with font size, color, justification and position.", "layer.add_text");
  shortcut("ae_animate", "Animate property", "Add keyframes (with easing) to one property, e.g. position/scale/opacity.", "property.keyframe");
  shortcut("ae_apply_look", "Apply look", "Apply a preset look (glow, drop_shadow, blur, brightness_contrast, cinematic) to a layer.", "look.apply");

  server.registerTool(
    "ae_render_frame",
    {
      title: "Render frame",
      description: "Render one frame of a comp to PNG and return it as an image so you can check the result visually.",
      inputSchema: { comp: z.union([z.string(), z.number().int()]).optional(), time: z.number().optional().describe("Seconds; default = comp's current time."), path: z.string().optional().describe("Save here instead of a temp file.") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ comp, time, path: outPath }) => {
      const target = outPath ?? path.join(FRAMES_DIR, `frame-${Date.now()}.png`);
      await fs.mkdir(path.dirname(target), { recursive: true });
      const r = await runOperation(transport, "render.frame", { comp, time, path: target }, 120_000);
      if (r.isError) return r;
      // AE writes the PNG asynchronously: wait until it exists and its size stops changing.
      let data: Buffer | null = null;
      let lastSize = -1;
      for (const deadline = Date.now() + 30_000; Date.now() < deadline; ) {
        try {
          const size = (await fs.stat(target)).size;
          if (size > 0 && size === lastSize) {
            data = await fs.readFile(target);
            break;
          }
          lastSize = size;
        } catch {
          /* not written yet */
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      if (!data) return errorResult("TIMEOUT", `After Effects accepted the render but ${target} did not appear within 30 s`, { retryable: true });
      if (!outPath) await fs.rm(target, { force: true });
      if (data.length > MAX_IMAGE_BYTES) {
        return okResult({ note: `frame is ${data.length} bytes, too large to inline; pass 'path' to keep the file`, path: outPath ?? null });
      }
      return {
        content: [
          { type: "text", text: JSON.stringify({ ok: true, bytes: data.length, path: outPath ?? null }) },
          { type: "image", data: data.toString("base64"), mimeType: "image/png" },
        ],
      };
    },
  );
}
