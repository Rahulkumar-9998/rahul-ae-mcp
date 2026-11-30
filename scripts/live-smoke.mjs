// Live smoke test against a running After Effects (needs the build: npm run build).
// Creates a throwaway comp, exercises the main operations, renders a frame,
// then undoes everything it added. Usage: node scripts/live-smoke.mjs
import { Transport } from "../dist/transport.js";
import { runOperation } from "../dist/tools.js";
import { FRAMES_DIR } from "../dist/config.js";
import path from "node:path";

const NAME = "MCP Smoke " + Date.now();
const t = new Transport();
console.log("status:", JSON.stringify(await t.status()));

let failures = 0;
async function step(label, op, args, timeoutMs = 90_000, expectError = false) {
  const r = await runOperation(t, op, args, timeoutMs);
  const body = JSON.parse(r.content[0].text);
  const tag = (!!r.isError === expectError) ? "ok  " : "FAIL";
  if (!!r.isError !== expectError) failures++;
  const out = JSON.stringify(body.result ?? body.error);
  console.log(`${tag} ${label}: ${out.length > 400 ? out.slice(0, 400) + "..." : out}`);
  return body;
}

await step("context", "context.get", {});
await step("comp.create", "comp.create", { name: NAME, width: 1280, height: 720, duration: 5, frameRate: 30, bgColor: "#101820" });
await step("add_text", "layer.add_text", { comp: NAME, text: "Hello MCP", fontSize: 96, color: "#ffffff", justification: "center", name: "Title" });
await step("add_shape", "layer.add_shape", { comp: NAME, shape: "rect", size: [300, 120], fill: "#ff5533", roundness: 20, name: "Box", position: [640, 520] });
await step("keyframes", "property.keyframe", {
  comp: NAME, layer: "Box", property: "position",
  keys: [{ time: 0, value: [200, 520], ease: "easy" }, { time: 2, value: [1080, 520], ease: "easy" }],
});
await step("opacity key", "property.keyframe", { comp: NAME, layer: "Title", property: "opacity", keys: [{ time: 0, value: 0, ease: "easy" }, { time: 1, value: 100, ease: "easy" }] });
await step("expression", "property.expression", { comp: NAME, layer: "Box", property: "rotation", expression: "Math.sin(time*3)*10" });
await step("look glow", "look.apply", { comp: NAME, layer: "Title", look: "glow" });
await step("effect.add blur", "effect.add", { comp: NAME, layer: "Box", effect: "ADBE Gaussian Blur 2", settings: { Blurriness: 2 } });
await step("effect.params", "effect.params", { comp: NAME, layer: "Title", effect: 1 });
await step("layer.set", "layer.set", { comp: NAME, layer: "Box", blendMode: "screen", transform: { scale: [120, 120] } });
await step("property.get", "property.get", { comp: NAME, layer: "Box", property: "position", includeKeys: true });
await step("batch", "batch.run", { operations: [
  { operation: "layer.add_null", args: { comp: NAME, name: "Ctrl" } },
  { operation: "layer.set", args: { comp: NAME, layer: "Box", parent: "Ctrl" } },
  { operation: "marker.add", args: { comp: NAME, time: 1, comment: "beat" } },
] });
await step("comp.info", "comp.info", { comp: NAME });
await step("error path (expected)", "layer.info", { comp: NAME, layer: "Nope" }, 30000, true);
const shot = path.join(FRAMES_DIR, "smoke.png");
const img = await runOperation(t, "render.frame", { comp: NAME, time: 1.5, path: shot }, 60000);
console.log(img.isError ? "FAIL" : "ok  ", "render.frame queued"); if (img.isError) failures++;
await step("undo", "project.undo", {});

console.log(failures ? `\n${failures} step(s) failed` : "\nall steps passed");
process.exit(failures ? 1 : 0);
