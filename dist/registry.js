// Operation registry: the single source of truth for what ae_do can run.
// Each entry declares its parameters with zod; arguments are validated on the
// Node side BEFORE anything reaches After Effects. The implementations live in
// jsx/ops.jsx under the same names.
//
// Conventions: time is in seconds, sizes/positions in pixels, colors are
// '#RRGGBB' or [r,g,b] floats 0..1, layer indexes are 1-based.
import { z } from "zod";
// ------------------------------------------------------------ shared pieces
const compRef = z
    .union([z.string(), z.number().int()])
    .optional()
    .describe("Composition name or numeric project-item id. Omit for the active comp.");
const layerRef = z.union([z.string(), z.number().int().min(1)]).describe("Layer index (1-based) or exact layer name.");
const seconds = z.number().describe("Time in seconds.");
const vec2 = z.array(z.number()).length(2);
const vec23 = z.array(z.number()).min(2).max(3);
const color = z
    .union([z.string().regex(/^#?[0-9a-fA-F]{6}$/), z.array(z.number().min(0).max(1)).min(3).max(4)])
    .describe("'#RRGGBB' or [r,g,b] floats in 0..1.");
const propPath = z
    .union([z.string(), z.array(z.union([z.string(), z.number().int()])).min(1)])
    .describe("Property path. Shortcuts: 'position','scale','rotation','opacity','anchor','sourceText'. Otherwise an array of names or matchNames, e.g. ['effects','Glow','Glow Radius'] or ['ADBE Transform Group','ADBE Position'].");
const propValue = z.union([z.number(), z.string(), z.boolean(), z.array(z.number())]);
const ease = z.enum(["linear", "hold", "easy", "easy_in", "easy_out"]);
const settings = z.record(z.string(), propValue).describe("Effect parameter name (or matchName) -> value.");
const filePath = z.string().min(1).describe("Absolute file path.");
const o = (shape) => z.strictObject(shape);
const ops = [
    // ----------------------------------------------------------------- context
    { name: "context.get", category: "inspect", readOnly: true, summary: "AE version, project path, active comp and selected layers.", params: o({}) },
    // ----------------------------------------------------------------- project
    { name: "project.info", category: "project", readOnly: true, summary: "Project path, item counts, bit depth, render-queue size.", params: o({}) },
    {
        name: "project.save", category: "project", readOnly: false, paths: ["path"],
        summary: "Save the project (pass path for a first save or Save As).",
        params: o({ path: filePath.optional() }),
    },
    {
        name: "project.open", category: "project", readOnly: false, undo: false, noBatch: true,
        summary: "Open an .aep (replaces the current project; AE prompts are suppressed, unsaved changes are NOT saved).",
        params: o({ path: filePath }),
    },
    { name: "project.undo", category: "project", readOnly: false, undo: false, suppress: false, noBatch: true, summary: "Undo the last change (one ae_do call = one undo step).", params: o({}) },
    { name: "project.redo", category: "project", readOnly: false, undo: false, suppress: false, noBatch: true, summary: "Redo.", params: o({}) },
    // -------------------------------------------------------------------- items
    {
        name: "item.list", category: "project", readOnly: true,
        summary: "List project items (comps, footage, folders) with ids.",
        params: o({ type: z.enum(["comp", "footage", "folder"]).optional(), folder: z.union([z.string(), z.number().int()]).optional() }),
    },
    {
        name: "item.create_folder", category: "project", readOnly: false,
        summary: "Create a project folder.",
        params: o({ name: z.string().min(1), parent: z.union([z.string(), z.number().int()]).optional() }),
    },
    {
        name: "footage.import", category: "project", readOnly: false,
        summary: "Import a file (or image sequence) into the project.",
        params: o({ path: filePath, name: z.string().optional(), folder: z.union([z.string(), z.number().int()]).optional(), sequence: z.boolean().optional() }),
    },
    // -------------------------------------------------------------------- comps
    {
        name: "comp.create", category: "comp", readOnly: false,
        summary: "Create a composition (defaults 1920x1080, 10 s, 30 fps) and open it.",
        params: o({
            name: z.string().min(1),
            width: z.number().int().min(4).max(30000).optional(),
            height: z.number().int().min(4).max(30000).optional(),
            pixelAspect: z.number().positive().optional(),
            duration: z.number().positive().optional().describe("Seconds."),
            frameRate: z.number().min(1).max(999).optional(),
            bgColor: color.optional(),
            folder: z.union([z.string(), z.number().int()]).optional(),
            activate: z.boolean().optional().describe("Open in the viewer (default true)."),
        }),
    },
    { name: "comp.info", category: "comp", readOnly: true, summary: "Comp settings plus a summary of every layer.", params: o({ comp: compRef }) },
    {
        name: "comp.set", category: "comp", readOnly: false,
        summary: "Change comp settings (name, size, duration, frame rate, background, work area, motion blur, current time).",
        params: o({
            comp: compRef,
            name: z.string().optional(),
            width: z.number().int().optional(),
            height: z.number().int().optional(),
            pixelAspect: z.number().positive().optional(),
            duration: z.number().positive().optional(),
            frameRate: z.number().optional(),
            bgColor: color.optional(),
            workAreaStart: z.number().optional(),
            workAreaDuration: z.number().optional(),
            motionBlur: z.boolean().optional(),
            displayStartTime: z.number().optional(),
            time: seconds.optional().describe("Move the comp's current time indicator."),
        }),
    },
    // ------------------------------------------------------------------- layers
    { name: "layer.list", category: "layer", readOnly: true, summary: "Layer summaries for a comp.", params: o({ comp: compRef }) },
    {
        name: "layer.info", category: "layer", readOnly: true,
        summary: "One layer in detail: transform values, keyframe counts, expressions, effects, masks, text.",
        params: o({ comp: compRef, layer: layerRef }),
    },
    {
        name: "layer.add_text", category: "layer", readOnly: false,
        summary: "Add a text layer.",
        params: o({
            comp: compRef,
            text: z.string(),
            name: z.string().optional(),
            fontSize: z.number().positive().optional(),
            font: z.string().optional().describe("PostScript font name, e.g. 'ArialMT', 'Arial-BoldMT'."),
            color: color.optional(),
            strokeColor: color.optional(),
            strokeWidth: z.number().min(0).optional(),
            justification: z.enum(["left", "center", "right"]).optional(),
            position: vec23.optional(),
            start: seconds.optional(),
            duration: z.number().positive().optional(),
        }),
    },
    {
        name: "layer.add_solid", category: "layer", readOnly: false,
        summary: "Add a solid (or adjustment) layer; defaults to full comp size.",
        params: o({
            comp: compRef, name: z.string().optional(), color: color.optional(),
            width: z.number().int().positive().optional(), height: z.number().int().positive().optional(),
            adjustment: z.boolean().optional(), position: vec23.optional(), start: seconds.optional(), duration: z.number().positive().optional(),
        }),
    },
    {
        name: "layer.add_null", category: "layer", readOnly: false,
        summary: "Add a null object.",
        params: o({ comp: compRef, name: z.string().optional(), position: vec23.optional(), start: seconds.optional(), duration: z.number().positive().optional() }),
    },
    {
        name: "layer.add_shape", category: "layer", readOnly: false,
        summary: "Add a shape layer with one rect/ellipse/star/polygon plus optional fill and stroke.",
        params: o({
            comp: compRef,
            shape: z.enum(["rect", "ellipse", "star", "polygon"]),
            name: z.string().optional(),
            size: vec2.optional().describe("[width,height] in px (default [200,200])."),
            fill: color.optional(), stroke: color.optional(), strokeWidth: z.number().min(0).optional(),
            roundness: z.number().min(0).optional().describe("Rect corner radius."),
            points: z.number().int().min(3).max(100).optional(), outerRadius: z.number().positive().optional(), innerRadius: z.number().positive().optional(),
            position: vec23.optional(), start: seconds.optional(), duration: z.number().positive().optional(),
        }),
    },
    {
        name: "layer.add_camera", category: "layer", readOnly: false,
        summary: "Add a camera.",
        params: o({ comp: compRef, name: z.string().optional(), zoom: z.number().positive().optional(), position: vec23.optional() }),
    },
    {
        name: "layer.add_light", category: "layer", readOnly: false,
        summary: "Add a light.",
        params: o({
            comp: compRef, name: z.string().optional(), lightType: z.enum(["point", "spot", "parallel", "ambient"]).optional(),
            intensity: z.number().min(0).optional(), color: color.optional(), position: vec23.optional(),
        }),
    },
    {
        name: "layer.add_footage", category: "layer", readOnly: false,
        summary: "Add a project item (footage or comp) to a comp as a layer.",
        params: o({
            comp: compRef, item: z.union([z.string(), z.number().int()]).describe("Project item name or id (see item.list)."),
            name: z.string().optional(), position: vec23.optional(), start: seconds.optional(), duration: z.number().positive().optional(),
        }),
    },
    {
        name: "layer.set", category: "layer", readOnly: false,
        summary: "Change flags, name, blend mode, parent, timing, track matte and static transform values of a layer. Use property.keyframe for animation.",
        params: o({
            comp: compRef, layer: layerRef,
            name: z.string().optional(), enabled: z.boolean().optional(), solo: z.boolean().optional(), shy: z.boolean().optional(), locked: z.boolean().optional(),
            threeD: z.boolean().optional(), label: z.number().int().min(0).max(16).optional(),
            blendMode: z.string().optional().describe("e.g. 'normal','add','multiply','screen','overlay','softLight','colorDodge'."),
            parent: z.union([z.string(), z.number().int().min(1), z.null()]).optional().describe("Parent layer, or null to unparent."),
            startTime: seconds.optional(), inPoint: seconds.optional(), outPoint: seconds.optional(), stretch: z.number().optional().describe("Time stretch in percent."),
            trackMatte: z
                .union([z.null(), z.strictObject({ layer: layerRef, type: z.enum(["alpha", "alpha_inverted", "luma", "luma_inverted"]) })])
                .optional(),
            transform: z
                .strictObject({
                position: vec23.optional(), scale: vec23.optional(), rotation: z.number().optional(), opacity: z.number().min(0).max(100).optional(),
                anchor: vec23.optional(), xRotation: z.number().optional(), yRotation: z.number().optional(), zRotation: z.number().optional(), orientation: vec23.optional(),
            })
                .optional(),
        }),
    },
    { name: "layer.delete", category: "layer", readOnly: false, summary: "Delete a layer.", params: o({ comp: compRef, layer: layerRef }) },
    { name: "layer.duplicate", category: "layer", readOnly: false, summary: "Duplicate a layer.", params: o({ comp: compRef, layer: layerRef, name: z.string().optional() }) },
    {
        name: "layer.move", category: "layer", readOnly: false,
        summary: "Change stacking order: to an index, or before/after another layer.",
        params: o({ comp: compRef, layer: layerRef, toIndex: z.number().int().min(1).optional(), before: layerRef.optional(), after: layerRef.optional() }),
    },
    // --------------------------------------------------------------- properties
    {
        name: "property.get", category: "property", readOnly: true,
        summary: "Read a property's value, keyframe count and expression (or list a group's children).",
        params: o({ comp: compRef, layer: layerRef, property: propPath, includeKeys: z.boolean().optional() }),
    },
    {
        name: "property.set", category: "property", readOnly: false,
        summary: "Set a property value (or, with time, a keyframe value). Fails if the property is animated and no time is given.",
        params: o({ comp: compRef, layer: layerRef, property: propPath, value: propValue, time: seconds.optional() }),
    },
    {
        name: "property.keyframe", category: "property", readOnly: false,
        summary: "Add keyframes to a property: [{time,value,ease?}]. ease: linear|hold|easy|easy_in|easy_out. clear:true removes existing keys first.",
        params: o({
            comp: compRef, layer: layerRef, property: propPath, clear: z.boolean().optional(),
            keys: z
                .array(z.strictObject({ time: seconds, value: propValue, ease: ease.optional(), influence: z.number().min(0.1).max(100).optional() }))
                .min(1),
        }),
    },
    {
        name: "property.expression", category: "property", readOnly: false,
        summary: "Set an expression on a property. Returns expressionError if AE rejects it.",
        params: o({ comp: compRef, layer: layerRef, property: propPath, expression: z.string(), enabled: z.boolean().optional() }),
    },
    // ------------------------------------------------------------------ effects
    {
        name: "effect.add", category: "effect", readOnly: false,
        summary: "Add an effect by matchName (e.g. 'ADBE Gaussian Blur 2') or exact display name, with optional settings.",
        params: o({ comp: compRef, layer: layerRef, effect: z.string(), name: z.string().optional(), settings: settings.optional() }),
    },
    {
        name: "effect.set", category: "effect", readOnly: false,
        summary: "Change parameters of an existing effect (by index or name) or enable/disable it.",
        params: o({ comp: compRef, layer: layerRef, effect: z.union([z.string(), z.number().int().min(1)]), enabled: z.boolean().optional(), settings: settings.optional() }),
    },
    { name: "effect.remove", category: "effect", readOnly: false, summary: "Remove an effect.", params: o({ comp: compRef, layer: layerRef, effect: z.union([z.string(), z.number().int().min(1)]) }) },
    {
        name: "effect.params", category: "effect", readOnly: true,
        summary: "List an effect's parameters with names, matchNames, values and ranges.",
        params: o({ comp: compRef, layer: layerRef, effect: z.union([z.string(), z.number().int().min(1)]) }),
    },
    {
        name: "look.apply", category: "effect", readOnly: false,
        summary: "Apply a preset look: glow, drop_shadow, blur, brightness_contrast, cinematic. intensity scales it (default 1).",
        params: o({ comp: compRef, layer: layerRef, look: z.enum(["glow", "drop_shadow", "blur", "brightness_contrast", "cinematic"]), intensity: z.number().min(0).max(5).optional() }),
    },
    // ------------------------------------------------------------ masks, markers
    {
        name: "mask.add", category: "mask", readOnly: false,
        summary: "Add a mask from polygon vertices [[x,y],...] in layer space.",
        params: o({
            comp: compRef, layer: layerRef, vertices: z.array(vec2).min(3), closed: z.boolean().optional(), name: z.string().optional(),
            feather: z.number().min(0).optional(), opacity: z.number().min(0).max(100).optional(), inverted: z.boolean().optional(),
        }),
    },
    {
        name: "marker.add", category: "marker", readOnly: false,
        summary: "Add a marker to a layer, or to the comp when layer is omitted.",
        params: o({ comp: compRef, layer: layerRef.optional(), time: seconds, comment: z.string().optional(), duration: z.number().min(0).optional() }),
    },
    // ------------------------------------------------------------------- render
    {
        name: "render.frame", category: "render", readOnly: true, paths: ["path"],
        summary: "Queue one frame of a comp to be saved as PNG; AE writes the file asynchronously, a moment AFTER this returns. Prefer the ae_render_frame tool, which waits for the file and returns the image.",
        params: o({ comp: compRef, time: seconds.optional(), path: filePath }),
    },
    {
        name: "render.queue_add", category: "render", readOnly: false, paths: ["path"],
        summary: "Add a comp to the render queue with an output path and optional templates.",
        params: o({ comp: compRef, path: filePath, renderTemplate: z.string().optional(), outputTemplate: z.string().optional() }),
    },
    { name: "render.queue_list", category: "render", readOnly: true, summary: "List render-queue items and status.", params: o({}) },
    { name: "render.queue_clear", category: "render", readOnly: false, summary: "Remove every render-queue item.", params: o({}) },
    {
        name: "render.start", category: "render", readOnly: false, noBatch: true, timeoutMs: 30 * 60_000,
        summary: "Render the queue. BLOCKS After Effects until finished; raise timeoutMs for long renders.",
        params: o({}),
    },
    // -------------------------------------------------------------------- batch
    {
        name: "batch.run", category: "batch", readOnly: false, noBatch: true,
        summary: "Run several operations in ONE call and ONE undo step. Prefer this over many ae_do calls.",
        params: o({
            operations: z.array(z.strictObject({ operation: z.string(), args: z.record(z.string(), z.unknown()).optional() })).min(1).max(200),
            stopOnError: z.boolean().optional().describe("Default true."),
        }),
    },
    // --------------------------------------------------------------------- eval
    {
        name: "eval.run", category: "eval", readOnly: false, noBatch: true,
        summary: "Run arbitrary ExtendScript (DISABLED unless AE_MCP_ENABLE_EVAL=1). Body of a function(payload, log, AE); use `return value;`.",
        params: o({ code: z.string().min(1), args: z.record(z.string(), z.unknown()).optional() }),
    },
];
const byName = new Map(ops.map((op) => [op.name, op]));
export const listOps = () => ops;
export const getOp = (name) => byName.get(name);
/** Closest operation names for an unknown name (substring, then shared prefix). */
export function suggest(name) {
    const tail = name.split(".").pop() ?? name;
    const head = name.split(".")[0];
    const hits = ops.filter((op) => op.name.includes(tail) || op.name.startsWith(head + ".")).map((op) => op.name);
    return hits.slice(0, 5);
}
export function formatIssues(err) {
    return err.issues.map((i) => `${i.path.length ? i.path.join(".") : "(args)"}: ${i.message}`).join("; ");
}
//# sourceMappingURL=registry.js.map