import { afterEach, describe, expect, it } from "vitest";

import { listOps, getOp } from "../src/registry.js";
import { denyOperation } from "../src/policy.js";
import { runOperation } from "../src/tools.js";
import type { ExecRequest, ExecResult, Transport } from "../src/transport.js";
import { RUNTIME_DIR } from "../src/config.js";
import path from "node:path";

class Mock {
  calls: ExecRequest[] = [];
  reply: ExecResult = { ok: true, result: { fine: true }, error: null, logs: [], durationMs: 1, via: "agent" };
  async execute(req: ExecRequest) {
    this.calls.push(req);
    return this.reply;
  }
}
const asT = (m: Mock) => m as unknown as Transport;
const body = (r: { content: unknown[] }) => JSON.parse((r.content[0] as { text: string }).text);

afterEach(() => {
  delete process.env.AE_MCP_READONLY;
  delete process.env.AE_MCP_ENABLE_EVAL;
  delete process.env.AE_MCP_ALLOW_CATEGORIES;
});

describe("registry", () => {
  it("has unique names and a strict schema for every operation", () => {
    const names = listOps().map((o) => o.name);
    expect(new Set(names).size).toBe(names.length);
    for (const op of listOps()) {
      expect(op.params.safeParse({ __bogus__: 1 }).success, op.name).toBe(false);
    }
  });

  it("every operation exists in ops.jsx", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../jsx/ops.jsx", import.meta.url), "utf8");
    for (const op of listOps()) {
      if (op.name === "eval.run") continue; // handled by the runtime, not ops.jsx
      expect(src.includes(`AE.def("${op.name}"`), op.name).toBe(true);
    }
  });
});

describe("runOperation", () => {
  it("rejects unknown operations with a suggestion and never contacts AE", async () => {
    const m = new Mock();
    const r = await runOperation(asT(m), "layer.add_txt", {});
    expect(r.isError).toBe(true);
    expect(body(r).error.code).toBe("UNKNOWN_OPERATION");
    expect(m.calls).toHaveLength(0);
  });

  it("rejects bad arguments before AE is contacted", async () => {
    const m = new Mock();
    const r = await runOperation(asT(m), "layer.add_text", { text: 5 });
    expect(body(r).error.code).toBe("INVALID_ARGS");
    const r2 = await runOperation(asT(m), "comp.create", { name: "x", surprise: true });
    expect(body(r2).error.code).toBe("INVALID_ARGS");
    expect(m.calls).toHaveLength(0);
  });

  it("sends validated args with an undo group", async () => {
    const m = new Mock();
    const r = await runOperation(asT(m), "layer.add_text", { text: "Hi", color: "#ff0000" });
    expect(r.isError).toBeUndefined();
    expect(m.calls[0]).toMatchObject({ kind: "op", op: "layer.add_text", undo: true, suppress: true });
  });

  it("runs undo/redo outside an undo group", async () => {
    const m = new Mock();
    await runOperation(asT(m), "project.undo", {});
    expect(m.calls[0]).toMatchObject({ undo: false, suppress: false });
  });

  it("read-only mode blocks writes but allows reads", async () => {
    process.env.AE_MCP_READONLY = "1";
    const m = new Mock();
    expect(body(await runOperation(asT(m), "layer.delete", { layer: 1 })).error.code).toBe("FORBIDDEN");
    expect((await runOperation(asT(m), "layer.list", {})).isError).toBeUndefined();
  });

  it("eval.run is off unless opted in, and never in read-only mode", async () => {
    const m = new Mock();
    expect(body(await runOperation(asT(m), "eval.run", { code: "return 1;" })).error.code).toBe("FORBIDDEN");
    process.env.AE_MCP_ENABLE_EVAL = "1";
    expect((await runOperation(asT(m), "eval.run", { code: "return 1;" })).isError).toBeUndefined();
    expect(m.calls[0].kind).toBe("eval");
    process.env.AE_MCP_READONLY = "1";
    expect(body(await runOperation(asT(m), "eval.run", { code: "return 1;" })).error.code).toBe("FORBIDDEN");
  });

  it("category allowlist applies", () => {
    process.env.AE_MCP_ALLOW_CATEGORIES = "layer";
    expect(denyOperation(getOp("effect.add")!)).not.toBeNull();
    expect(denyOperation(getOp("layer.list")!)).toBeNull();
  });

  it("refuses output paths inside the mailbox", async () => {
    const m = new Mock();
    const r = await runOperation(asT(m), "render.frame", { path: path.join(RUNTIME_DIR, "x.png") });
    expect(body(r).error.code).toBe("FORBIDDEN");
  });

  it("batch.run validates every step, including policy, before sending anything", async () => {
    const m = new Mock();
    const bad = await runOperation(asT(m), "batch.run", { operations: [{ operation: "layer.list" }, { operation: "layer.add_text", args: { text: 1 } }] });
    expect(body(bad).error.message).toContain("operations[1]");
    const nested = await runOperation(asT(m), "batch.run", { operations: [{ operation: "render.start" }] });
    expect(body(nested).error.code).toBe("INVALID_ARGS");
    expect(m.calls).toHaveLength(0);
    const good = await runOperation(asT(m), "batch.run", { operations: [{ operation: "comp.create", args: { name: "A" } }, { operation: "layer.list" }] });
    expect(good.isError).toBeUndefined();
    expect(m.calls).toHaveLength(1);
  });

  it("maps transport failures to a structured error", async () => {
    const m = new Mock();
    m.reply = { ok: false, result: null, error: { code: "TIMEOUT", message: "slow", retryable: true }, logs: [], durationMs: 5, via: "push" };
    const r = await runOperation(asT(m), "layer.list", {});
    expect(r.isError).toBe(true);
    expect(body(r).error).toMatchObject({ code: "TIMEOUT", retryable: true });
  });
});
