// End-to-end check of the real stdio server with the official MCP client.
// Needs the build and a running After Effects. Usage: node scripts/mcp-client-smoke.mjs
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

const server = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const client = new Client({ name: "smoke", version: "0.0.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [server] }));

const tools = await client.listTools();
console.log("tools:", tools.tools.map((t) => t.name).join(", "));

const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  const kinds = r.content.map((c) => c.type + (c.type === "image" ? `(${c.data.length} b64 chars)` : "")).join("+");
  const text = r.content.find((c) => c.type === "text")?.text ?? "";
  console.log(`${r.isError ? "ERR " : "ok  "} ${name} [${kinds}] ${text.slice(0, 260)}`);
  return r;
};

await call("ae_context");
await call("ae_catalog", { category: "layer" });
await call("ae_catalog", { operation: "property.keyframe" });
await call("ae_create_comp", { name: "Client Smoke", duration: 4 });
await call("ae_add_text", { comp: "Client Smoke", text: "Via MCP", fontSize: 120, color: "#ffcc00" });
await call("ae_animate", { comp: "Client Smoke", layer: 1, property: "scale", keys: [{ time: 0, value: [0, 0], ease: "easy" }, { time: 1, value: [100, 100], ease: "easy" }] });
await call("ae_apply_look", { comp: "Client Smoke", layer: 1, look: "drop_shadow" });
const img = await call("ae_render_frame", { comp: "Client Smoke", time: 2 });
await call("ae_do", { operation: "layer.add_txt", args: {} });
await call("ae_do", { operation: "eval.run", args: { code: "return 1;" } });
await call("ae_do", { operation: "project.undo" });
await client.close();
console.log(img.content.some((c) => c.type === "image") ? "\nrender_frame returned an image" : "\nNO IMAGE returned");
