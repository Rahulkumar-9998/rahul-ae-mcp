// ae-mcp operations (ExtendScript / ES3).
// Every operation receives ONE plain args object (already validated on the
// Node side) and returns JSON-safe data. Arguments never get spliced into
// source text, so there is nothing to escape.

AE.def = function (name, fn) { AE.ops[name] = fn; };

// ---------------------------------------------------------------- lookups

AE.names = function (list) {
    var out = [];
    var i;
    for (i = 0; i < list.length; i++) out.push(list[i]);
    return out.join(", ");
};

AE.getComp = function (ref) {
    var i, it, hits = [], names = [];
    if (ref === undefined || ref === null) {
        it = app.project.activeItem;
        if (!(it instanceof CompItem)) AE.fail("NO_COMP", "no active composition; pass 'comp' (name or id)");
        return it;
    }
    if (typeof ref === "number") {
        it = app.project.itemByID(ref);
        if (it instanceof CompItem) return it;
        AE.fail("NOT_FOUND", "no composition with id " + ref);
    }
    for (i = 1; i <= app.project.numItems; i++) {
        it = app.project.item(i);
        if (it instanceof CompItem) {
            names.push(it.name);
            if (it.name === ref) hits.push(it);
        }
    }
    if (hits.length === 0) AE.fail("NOT_FOUND", "no composition named '" + ref + "'. Comps: " + AE.names(names));
    if (hits.length > 1) AE.fail("AMBIGUOUS", hits.length + " compositions are named '" + ref + "'; pass the numeric id (see item.list)");
    return hits[0];
};

AE.getItem = function (ref) {
    var i, it, hits = [];
    if (typeof ref === "number") {
        it = app.project.itemByID(ref);
        if (it) return it;
        AE.fail("NOT_FOUND", "no project item with id " + ref);
    }
    for (i = 1; i <= app.project.numItems; i++) {
        it = app.project.item(i);
        if (it.name === ref) hits.push(it);
    }
    if (hits.length === 0) AE.fail("NOT_FOUND", "no project item named '" + ref + "'");
    if (hits.length > 1) AE.fail("AMBIGUOUS", hits.length + " items are named '" + ref + "'; pass the numeric id");
    return hits[0];
};

AE.getFolder = function (ref) {
    var it = AE.getItem(ref);
    if (!(it instanceof FolderItem)) AE.fail("NOT_FOUND", "'" + ref + "' is not a folder");
    return it;
};

AE.getLayer = function (comp, ref) {
    var i, hits = [];
    if (typeof ref === "number") {
        if (ref < 1 || ref > comp.numLayers) AE.fail("NOT_FOUND", "layer index " + ref + " out of range 1.." + comp.numLayers);
        return comp.layer(ref);
    }
    for (i = 1; i <= comp.numLayers; i++) if (comp.layer(i).name === ref) hits.push(comp.layer(i));
    if (hits.length === 0) AE.fail("NOT_FOUND", "no layer named '" + ref + "' in '" + comp.name + "'");
    if (hits.length > 1) AE.fail("AMBIGUOUS", hits.length + " layers are named '" + ref + "'; use the index");
    return hits[0];
};

AE.layerType = function (l) {
    try {
        if (l instanceof TextLayer) return "text";
        if (l instanceof ShapeLayer) return "shape";
        if (l instanceof CameraLayer) return "camera";
        if (l instanceof LightLayer) return "light";
        if (l instanceof AVLayer) {
            if (l.nullLayer) return "null";
            if (l.adjustmentLayer) return "adjustment";
            if (l.source instanceof CompItem) return "precomp";
            if (l.source && l.source.mainSource instanceof SolidSource) return "solid";
            return "footage";
        }
    } catch (e) { /* fall through */ }
    return "unknown";
};

// ----------------------------------------------------------- property paths

AE.TRANSFORM_KEYS = {
    anchor: "ADBE Anchor Point", anchorPoint: "ADBE Anchor Point", position: "ADBE Position",
    scale: "ADBE Scale", rotation: "ADBE Rotate Z", zRotation: "ADBE Rotate Z",
    xRotation: "ADBE Rotate X", yRotation: "ADBE Rotate Y", orientation: "ADBE Orientation",
    opacity: "ADBE Opacity"
};
AE.GROUP_KEYS = {
    transform: "ADBE Transform Group", effects: "ADBE Effect Parade", masks: "ADBE Mask Parade",
    contents: "ADBE Root Vectors Group", text: "ADBE Text Properties", sourceText: "ADBE Text Document"
};

AE.expandPath = function (path) {
    var p = [];
    var i, seg;
    if (typeof path === "string") path = [path];
    for (i = 0; i < path.length; i++) p.push(path[i]);
    if (typeof p[0] === "string" && AE.TRANSFORM_KEYS.hasOwnProperty(p[0])) p.unshift("transform");
    for (i = 0; i < p.length; i++) {
        seg = p[i];
        if (typeof seg !== "string") continue;
        if (i === 0 && seg === "sourceText") { p.splice(0, 1, "text", "sourceText"); continue; }
        if (AE.GROUP_KEYS.hasOwnProperty(seg)) p[i] = AE.GROUP_KEYS[seg];
        else if (i === 1 && p[0] === "ADBE Transform Group" && AE.TRANSFORM_KEYS.hasOwnProperty(seg)) p[i] = AE.TRANSFORM_KEYS[seg];
    }
    return p;
};

AE.childNames = function (p) {
    var out = [];
    var i, c;
    try {
        for (i = 1; i <= p.numProperties; i++) {
            c = p.property(i);
            out.push(c.name + " [" + c.matchName + "]");
        }
    } catch (e) { /* leaf */ }
    return out.join(", ");
};

AE.getProp = function (root, path) {
    var p = root;
    var segs = AE.expandPath(path);
    var i, nxt;
    for (i = 0; i < segs.length; i++) {
        nxt = null;
        try { nxt = p.property(segs[i]); } catch (e) { nxt = null; }
        if (!nxt) AE.fail("NOT_FOUND", "property '" + segs[i] + "' not found under '" + (p.name || "layer") + "'. Children: " + AE.childNames(p));
        p = nxt;
    }
    return p;
};

// ------------------------------------------------------------------ values

AE.color = function (v) {
    var m;
    if (typeof v === "string") {
        m = /^#?([0-9a-fA-F]{6})$/.exec(v);
        if (!m) AE.fail("INVALID_ARGS", "color must be '#RRGGBB' or [r,g,b] in 0..1, got '" + v + "'");
        return [parseInt(m[1].substr(0, 2), 16) / 255, parseInt(m[1].substr(2, 2), 16) / 255, parseInt(m[1].substr(4, 2), 16) / 255];
    }
    return [v[0], v[1], v[2]];
};

AE.leaf = function (prop) {
    if (prop.propertyType !== PropertyType.PROPERTY) AE.fail("NOT_A_PROPERTY", "'" + prop.name + "' is a group, not a settable property. Children: " + AE.childNames(prop));
    return prop;
};

// Convert a JSON value into what this specific property expects.
AE.coerce = function (prop, v) {
    var cur, td;
    if (prop.propertyValueType === PropertyValueType.COLOR) {
        var c = (typeof v === "string") ? AE.color(v) : v;
        return [c[0], c[1], c[2], (c.length > 3) ? c[3] : 1];
    }
    if (prop.propertyValueType === PropertyValueType.TEXT_DOCUMENT && typeof v === "string") {
        td = prop.value;
        td.text = v;
        return td;
    }
    if (v instanceof Array) {
        try {
            cur = prop.value;
            if (cur instanceof Array && cur.length !== v.length) {
                if (v.length < cur.length) { v = v.concat(cur.slice(v.length)); }
                else { v = v.slice(0, cur.length); }
            }
        } catch (e) { /* use as is */ }
    }
    return v;
};

AE.jsonValue = function (prop) {
    var v;
    try { v = prop.value; } catch (e) { return null; }
    if (v === null || v === undefined) return null;
    if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
    if (v instanceof Array) { var o = []; var i; for (i = 0; i < v.length; i++) o.push(v[i]); return o; }
    try { if (v instanceof TextDocument) return { text: v.text, font: v.font, fontSize: v.fontSize }; } catch (e1) { /* n/a */ }
    try { if (v instanceof Shape) return { vertices: v.vertices, closed: v.closed }; } catch (e2) { /* n/a */ }
    try { if (v instanceof MarkerValue) return { comment: v.comment }; } catch (e3) { /* n/a */ }
    return String(v);
};

AE.blendName = function (mode) {
    var names = ["NORMAL", "DISSOLVE", "ADD", "MULTIPLY", "SCREEN", "OVERLAY", "SOFT_LIGHT", "HARD_LIGHT",
        "COLOR_DODGE", "COLOR_BURN", "DARKEN", "LIGHTEN", "DIFFERENCE", "EXCLUSION", "HUE", "SATURATION",
        "COLOR", "LUMINOSITY", "LINEAR_DODGE", "LINEAR_BURN", "LINEAR_LIGHT", "VIVID_LIGHT", "PIN_LIGHT",
        "HARD_MIX", "LIGHTER_COLOR", "DARKER_COLOR", "SUBTRACT", "DIVIDE"];
    var i;
    for (i = 0; i < names.length; i++) {
        try { if (BlendingMode[names[i]] === mode) return names[i].toLowerCase(); } catch (e) { /* missing */ }
    }
    return String(mode);
};

AE.blendValue = function (name) {
    var key = String(name).replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase();
    if (BlendingMode[key] === undefined) AE.fail("INVALID_ARGS", "unknown blend mode '" + name + "'");
    return BlendingMode[key];
};

// ---------------------------------------------------------------- summaries

AE.compSummary = function (c) {
    return {
        id: c.id, name: c.name, width: c.width, height: c.height, pixelAspect: c.pixelAspect,
        duration: c.duration, frameRate: c.frameRate, bgColor: c.bgColor, numLayers: c.numLayers,
        workAreaStart: c.workAreaStart, workAreaDuration: c.workAreaDuration,
        motionBlur: c.motionBlur, displayStartTime: c.displayStartTime, time: c.time
    };
};

AE.layerSummary = function (l) {
    var s = {
        index: l.index, name: l.name, type: AE.layerType(l), enabled: l.enabled, solo: l.solo,
        shy: l.shy, locked: l.locked, inPoint: l.inPoint, outPoint: l.outPoint, startTime: l.startTime,
        parent: l.parent ? l.parent.index : null
    };
    try { s.threeD = l.threeDLayer; } catch (e) { /* camera/light */ }
    try { s.blendMode = AE.blendName(l.blendingMode); } catch (e2) { /* n/a */ }
    return s;
};

AE.applyCommon = function (layer, a) {
    if (a.name !== undefined) layer.name = a.name;
    if (a.start !== undefined) layer.startTime = a.start;
    if (a.duration !== undefined) layer.outPoint = layer.inPoint + a.duration;
    if (a.position !== undefined) AE.getProp(layer, ["transform", "position"]).setValue(AE.coerce(AE.getProp(layer, ["transform", "position"]), a.position));
};

AE.applySettings = function (fx, settings, warnings) {
    var k, p;
    for (k in settings) {
        if (!settings.hasOwnProperty(k)) continue;
        try {
            p = fx.property(k);
            if (!p) { warnings.push("no parameter '" + k + "'. Available: " + AE.childNames(fx)); continue; }
            p.setValue(AE.coerce(p, settings[k]));
        } catch (e) {
            warnings.push("could not set '" + k + "': " + e.message);
        }
    }
};

// ------------------------------------------------------------------ context

AE.def("context.get", function () {
    var ctx = {
        aeVersion: app.version, build: app.buildName, language: app.isoLanguage,
        project: {
            path: app.project.file ? app.project.file.fsName : null,
            numItems: app.project.numItems,
            bitsPerChannel: app.project.bitsPerChannel
        },
        activeComp: null, selectedLayers: []
    };
    var it = app.project.activeItem;
    var i;
    if (it instanceof CompItem) {
        ctx.activeComp = AE.compSummary(it);
        for (i = 0; i < it.selectedLayers.length; i++) ctx.selectedLayers.push({ index: it.selectedLayers[i].index, name: it.selectedLayers[i].name });
    }
    return ctx;
});

// ------------------------------------------------------------------ project

AE.def("project.info", function () {
    var p = app.project;
    var counts = { comps: 0, footage: 0, folders: 0 };
    var i, it;
    for (i = 1; i <= p.numItems; i++) {
        it = p.item(i);
        if (it instanceof CompItem) counts.comps++;
        else if (it instanceof FolderItem) counts.folders++;
        else counts.footage++;
    }
    return {
        path: p.file ? p.file.fsName : null, numItems: p.numItems, counts: counts,
        bitsPerChannel: p.bitsPerChannel, renderQueueItems: p.renderQueue.numItems,
        activeItem: p.activeItem ? p.activeItem.name : null
    };
});

AE.def("project.save", function (a) {
    var f;
    if (a.path) {
        f = new File(a.path);
        if (!f.parent.exists) f.parent.create();
        app.project.save(f);
    } else {
        if (!app.project.file) AE.fail("NO_PATH", "project has never been saved; pass 'path'");
        app.project.save();
    }
    return { path: app.project.file ? app.project.file.fsName : null };
});

AE.def("project.open", function (a) {
    var f = new File(a.path);
    if (!f.exists) AE.fail("NOT_FOUND", "file not found: " + a.path);
    app.open(f);
    return { path: app.project.file ? app.project.file.fsName : null, numItems: app.project.numItems };
});

AE.def("project.undo", function () { app.executeCommand(16); return { done: true }; });
AE.def("project.redo", function () { app.executeCommand(2035); return { done: true }; });

// -------------------------------------------------------------------- items

AE.def("item.list", function (a) {
    var out = [];
    var i, it, row, want = a.type;
    var folder = (a.folder !== undefined) ? AE.getFolder(a.folder) : null;
    for (i = 1; i <= app.project.numItems; i++) {
        it = app.project.item(i);
        row = { id: it.id, name: it.name };
        if (it instanceof CompItem) row.type = "comp";
        else if (it instanceof FolderItem) row.type = "folder";
        else row.type = "footage";
        if (want && row.type !== want) continue;
        if (folder && it.parentFolder !== folder) continue;
        if (it.parentFolder && it.parentFolder !== app.project.rootFolder) row.folder = it.parentFolder.name;
        if (row.type === "comp") { row.width = it.width; row.height = it.height; row.duration = it.duration; row.frameRate = it.frameRate; row.numLayers = it.numLayers; }
        if (row.type === "footage") {
            try { row.width = it.width; row.height = it.height; row.duration = it.duration; } catch (e) { /* n/a */ }
            try { if (it.mainSource && it.mainSource.file) row.file = it.mainSource.file.fsName; } catch (e2) { /* n/a */ }
            try { row.missing = it.footageMissing; } catch (e3) { /* n/a */ }
        }
        out.push(row);
    }
    return out;
});

AE.def("item.create_folder", function (a) {
    var f = app.project.items.addFolder(a.name);
    if (a.parent !== undefined) f.parentFolder = AE.getFolder(a.parent);
    return { id: f.id, name: f.name };
});

AE.def("footage.import", function (a) {
    var f = new File(a.path);
    if (!f.exists) AE.fail("NOT_FOUND", "file not found: " + a.path);
    var io = new ImportOptions(f);
    if (a.sequence) io.sequence = true;
    var it = app.project.importFile(io);
    if (a.name) it.name = a.name;
    if (a.folder !== undefined) it.parentFolder = AE.getFolder(a.folder);
    var r = { id: it.id, name: it.name };
    try { r.width = it.width; r.height = it.height; r.duration = it.duration; } catch (e) { /* n/a */ }
    return r;
});

// ------------------------------------------------------------------- comps

AE.def("comp.create", function (a) {
    var c = app.project.items.addComp(a.name, a.width || 1920, a.height || 1080, a.pixelAspect || 1, a.duration || 10, a.frameRate || 30);
    if (a.bgColor !== undefined) c.bgColor = AE.color(a.bgColor);
    if (a.folder !== undefined) c.parentFolder = AE.getFolder(a.folder);
    if (a.activate !== false) { try { c.openInViewer(); } catch (e) { /* no UI */ } }
    return AE.compSummary(c);
});

AE.def("comp.info", function (a) {
    var c = AE.getComp(a.comp);
    var s = AE.compSummary(c);
    var i;
    s.layers = [];
    for (i = 1; i <= c.numLayers; i++) s.layers.push(AE.layerSummary(c.layer(i)));
    return s;
});

AE.def("comp.set", function (a) {
    var c = AE.getComp(a.comp);
    var keys = ["name", "width", "height", "pixelAspect", "duration", "frameRate", "workAreaStart",
        "workAreaDuration", "motionBlur", "displayStartTime", "time"];
    var i;
    for (i = 0; i < keys.length; i++) if (a[keys[i]] !== undefined) c[keys[i]] = a[keys[i]];
    if (a.bgColor !== undefined) c.bgColor = AE.color(a.bgColor);
    return AE.compSummary(c);
});

// ------------------------------------------------------------------ layers

AE.def("layer.list", function (a) {
    var c = AE.getComp(a.comp);
    var out = [];
    var i;
    for (i = 1; i <= c.numLayers; i++) out.push(AE.layerSummary(c.layer(i)));
    return out;
});

AE.def("layer.info", function (a) {
    var c = AE.getComp(a.comp);
    var l = AE.getLayer(c, a.layer);
    var s = AE.layerSummary(l);
    var keys = ["position", "scale", "rotation", "opacity", "anchor"];
    var i, p, fx, m;
    s.transform = {};
    for (i = 0; i < keys.length; i++) {
        try { p = AE.getProp(l, [keys[i]]); s.transform[keys[i]] = { value: AE.jsonValue(p), keys: p.numKeys, expression: p.expressionEnabled ? p.expression : null }; } catch (e) { /* not on this layer type */ }
    }
    s.effects = [];
    try {
        fx = l.property("ADBE Effect Parade");
        for (i = 1; i <= fx.numProperties; i++) s.effects.push({ index: i, name: fx.property(i).name, matchName: fx.property(i).matchName, enabled: fx.property(i).enabled });
    } catch (e1) { /* no effects on this layer */ }
    try { m = l.property("ADBE Mask Parade"); s.masks = m.numProperties; } catch (e2) { s.masks = 0; }
    try { if (l instanceof TextLayer) s.text = AE.jsonValue(AE.getProp(l, ["sourceText"])); } catch (e3) { /* n/a */ }
    return s;
});

AE.def("layer.add_text", function (a) {
    var c = AE.getComp(a.comp);
    var l = c.layers.addText(a.text);
    var tp = l.property("ADBE Text Properties").property("ADBE Text Document");
    var td = tp.value;
    if (a.fontSize !== undefined) td.fontSize = a.fontSize;
    if (a.font !== undefined) td.font = a.font;
    if (a.color !== undefined) { td.fillColor = AE.color(a.color); td.applyFill = true; }
    if (a.strokeColor !== undefined) { td.strokeColor = AE.color(a.strokeColor); td.applyStroke = true; if (a.strokeWidth !== undefined) td.strokeWidth = a.strokeWidth; }
    if (a.justification !== undefined) {
        td.justification = { left: ParagraphJustification.LEFT_JUSTIFY, center: ParagraphJustification.CENTER_JUSTIFY, right: ParagraphJustification.RIGHT_JUSTIFY }[a.justification];
    }
    tp.setValue(td);
    AE.applyCommon(l, a);
    return AE.layerSummary(l);
});

AE.def("layer.add_solid", function (a) {
    var c = AE.getComp(a.comp);
    var l = c.layers.addSolid(AE.color(a.color || "#808080"), a.name || "Solid", a.width || c.width, a.height || c.height, 1.0, a.duration || c.duration);
    if (a.adjustment) l.adjustmentLayer = true;
    var b = { start: a.start, position: a.position };
    AE.applyCommon(l, b);
    return AE.layerSummary(l);
});

AE.def("layer.add_null", function (a) {
    var c = AE.getComp(a.comp);
    var l = c.layers.addNull(a.duration || c.duration);
    AE.applyCommon(l, { name: a.name, start: a.start, position: a.position });
    return AE.layerSummary(l);
});

AE.def("layer.add_shape", function (a) {
    var c = AE.getComp(a.comp);
    var l = c.layers.addShape();
    l.name = a.name || (a.shape.charAt(0).toUpperCase() + a.shape.substr(1));
    var group = l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    var gc = group.property("ADBE Vectors Group");
    var size = a.size || [200, 200];
    var shp, st, fill, stroke;
    if (a.shape === "rect") {
        shp = gc.addProperty("ADBE Vector Shape - Rect");
        shp.property("ADBE Vector Rect Size").setValue(size);
        if (a.roundness !== undefined) shp.property("ADBE Vector Rect Roundness").setValue(a.roundness);
    } else if (a.shape === "ellipse") {
        shp = gc.addProperty("ADBE Vector Shape - Ellipse");
        shp.property("ADBE Vector Ellipse Size").setValue(size);
    } else {
        shp = gc.addProperty("ADBE Vector Shape - Star");
        st = (a.shape === "star") ? 1 : 2;
        shp.property("ADBE Vector Star Type").setValue(st);
        shp.property("ADBE Vector Star Points").setValue(a.points || (st === 1 ? 5 : 6));
        shp.property("ADBE Vector Star Outer Radius").setValue(a.outerRadius || size[0] / 2);
        if (st === 1) shp.property("ADBE Vector Star Inner Radius").setValue(a.innerRadius || (a.outerRadius || size[0] / 2) * 0.45);
    }
    if (a.fill !== undefined) {
        fill = gc.addProperty("ADBE Vector Graphic - Fill");
        fill.property("ADBE Vector Fill Color").setValue(AE.coerce(fill.property("ADBE Vector Fill Color"), a.fill));
    }
    if (a.stroke !== undefined) {
        stroke = gc.addProperty("ADBE Vector Graphic - Stroke");
        stroke.property("ADBE Vector Stroke Color").setValue(AE.coerce(stroke.property("ADBE Vector Stroke Color"), a.stroke));
        stroke.property("ADBE Vector Stroke Width").setValue(a.strokeWidth || 4);
    }
    AE.applyCommon(l, { start: a.start, duration: a.duration, position: a.position });
    return AE.layerSummary(l);
});

AE.def("layer.add_camera", function (a) {
    var c = AE.getComp(a.comp);
    var l = c.layers.addCamera(a.name || "Camera", [c.width / 2, c.height / 2]);
    if (a.zoom !== undefined) AE.getProp(l, ["ADBE Camera Options Group", "ADBE Camera Zoom"]).setValue(a.zoom);
    if (a.position !== undefined) AE.getProp(l, ["position"]).setValue(AE.coerce(AE.getProp(l, ["position"]), a.position));
    return AE.layerSummary(l);
});

AE.def("layer.add_light", function (a) {
    var c = AE.getComp(a.comp);
    var l = c.layers.addLight(a.name || "Light", [c.width / 2, c.height / 2]);
    if (a.lightType) l.lightType = { point: LightType.POINT, spot: LightType.SPOT, parallel: LightType.PARALLEL, ambient: LightType.AMBIENT }[a.lightType];
    if (a.intensity !== undefined) AE.getProp(l, ["ADBE Light Options Group", "ADBE Light Intensity"]).setValue(a.intensity);
    if (a.color !== undefined) AE.getProp(l, ["ADBE Light Options Group", "ADBE Light Color"]).setValue(AE.color(a.color));
    if (a.position !== undefined) AE.getProp(l, ["position"]).setValue(AE.coerce(AE.getProp(l, ["position"]), a.position));
    return AE.layerSummary(l);
});

AE.def("layer.add_footage", function (a) {
    var c = AE.getComp(a.comp);
    var it = AE.getItem(a.item);
    if (it instanceof FolderItem) AE.fail("INVALID_ARGS", "'" + it.name + "' is a folder");
    var l = c.layers.add(it);
    AE.applyCommon(l, { name: a.name, start: a.start, duration: a.duration, position: a.position });
    return AE.layerSummary(l);
});

AE.def("layer.set", function (a) {
    var c = AE.getComp(a.comp);
    var l = AE.getLayer(c, a.layer);
    var flags = ["enabled", "solo", "shy", "locked"];
    var i, t, k, p, m;
    for (i = 0; i < flags.length; i++) if (a[flags[i]] !== undefined) l[flags[i]] = a[flags[i]];
    if (a.name !== undefined) l.name = a.name;
    if (a.label !== undefined) l.label = a.label;
    if (a.threeD !== undefined) l.threeDLayer = a.threeD;
    if (a.blendMode !== undefined) l.blendingMode = AE.blendValue(a.blendMode);
    if (a.parent !== undefined) l.parent = (a.parent === null) ? null : AE.getLayer(c, a.parent);
    if (a.startTime !== undefined) l.startTime = a.startTime;
    if (a.inPoint !== undefined) l.inPoint = a.inPoint;
    if (a.outPoint !== undefined) l.outPoint = a.outPoint;
    if (a.stretch !== undefined) l.stretch = a.stretch;
    if (a.trackMatte !== undefined) {
        if (a.trackMatte === null) { l.trackMatteType = TrackMatteType.NO_TRACK_MATTE; }
        else {
            if (typeof l.setTrackMatte !== "function") AE.fail("UNSUPPORTED", "track mattes via script need After Effects 2023 (23.0) or newer");
            m = { alpha: TrackMatteType.ALPHA, alpha_inverted: TrackMatteType.ALPHA_INVERTED, luma: TrackMatteType.LUMA, luma_inverted: TrackMatteType.LUMA_INVERTED }[a.trackMatte.type];
            l.setTrackMatte(AE.getLayer(c, a.trackMatte.layer), m);
        }
    }
    if (a.transform) {
        t = a.transform;
        for (k in t) {
            if (!t.hasOwnProperty(k)) continue;
            if (!AE.TRANSFORM_KEYS.hasOwnProperty(k)) AE.fail("INVALID_ARGS", "unknown transform key '" + k + "'");
            p = AE.getProp(l, [k]);
            if (p.numKeys > 0) AE.fail("HAS_KEYFRAMES", "'" + k + "' is animated; use property.keyframe or property.set with 'time'");
            p.setValue(AE.coerce(p, t[k]));
        }
    }
    return AE.layerSummary(l);
});

AE.def("layer.delete", function (a) {
    var c = AE.getComp(a.comp);
    var l = AE.getLayer(c, a.layer);
    var n = l.name;
    l.remove();
    return { deleted: n };
});

AE.def("layer.duplicate", function (a) {
    var c = AE.getComp(a.comp);
    var d = AE.getLayer(c, a.layer).duplicate();
    if (a.name) d.name = a.name;
    return AE.layerSummary(d);
});

AE.def("layer.move", function (a) {
    var c = AE.getComp(a.comp);
    var l = AE.getLayer(c, a.layer);
    if (a.toIndex !== undefined) {
        if (a.toIndex < 1 || a.toIndex > c.numLayers) AE.fail("INVALID_ARGS", "toIndex out of range 1.." + c.numLayers);
        if (a.toIndex === 1) l.moveToBeginning();
        else if (a.toIndex === c.numLayers) l.moveToEnd();
        else if (a.toIndex < l.index) l.moveBefore(c.layer(a.toIndex));
        else l.moveAfter(c.layer(a.toIndex));
    } else if (a.before !== undefined) l.moveBefore(AE.getLayer(c, a.before));
    else if (a.after !== undefined) l.moveAfter(AE.getLayer(c, a.after));
    else AE.fail("INVALID_ARGS", "pass toIndex, before or after");
    return AE.layerSummary(l);
});

// -------------------------------------------------------------- properties

AE.def("property.get", function (a) {
    var l = AE.getLayer(AE.getComp(a.comp), a.layer);
    var p = AE.getProp(l, a.property);
    if (p.propertyType !== PropertyType.PROPERTY) return { group: true, name: p.name, matchName: p.matchName, children: AE.childNames(p) };
    var r = { name: p.name, matchName: p.matchName, value: AE.jsonValue(p), numKeys: p.numKeys, expression: p.expressionEnabled ? p.expression : null };
    var i, keys = [];
    if (a.includeKeys && p.numKeys > 0) {
        for (i = 1; i <= p.numKeys; i++) keys.push({ index: i, time: p.keyTime(i), value: AE.jsonValue({ value: p.keyValue(i) }) });
        r.keys = keys;
    }
    return r;
});

AE.def("property.set", function (a) {
    var l = AE.getLayer(AE.getComp(a.comp), a.layer);
    var p = AE.leaf(AE.getProp(l, a.property));
    var v = AE.coerce(p, a.value);
    if (a.time !== undefined) p.setValueAtTime(a.time, v);
    else {
        if (p.numKeys > 0) AE.fail("HAS_KEYFRAMES", "property is animated; pass 'time' to set a keyframe or use property.keyframe with clear:true");
        p.setValue(v);
    }
    return { name: p.name, value: AE.jsonValue(p) };
});

AE.easeSet = function (p, idx, ease, influence) {
    var dims = 1;
    var infl = influence || 33.333;
    var KI = KeyframeInterpolationType;
    if (!p.isSpatial) { try { if (p.value instanceof Array) dims = p.value.length; } catch (e) { dims = 1; } }
    function mk(speed, i) { var arr = []; var d; for (d = 0; d < dims; d++) arr.push(new KeyframeEase(speed, i)); return arr; }
    if (ease === "linear") p.setInterpolationTypeAtKey(idx, KI.LINEAR, KI.LINEAR);
    else if (ease === "hold") p.setInterpolationTypeAtKey(idx, KI.HOLD, KI.HOLD);
    else if (ease === "easy") { p.setInterpolationTypeAtKey(idx, KI.BEZIER, KI.BEZIER); p.setTemporalEaseAtKey(idx, mk(0, infl), mk(0, infl)); }
    else if (ease === "easy_in") { p.setInterpolationTypeAtKey(idx, KI.BEZIER, KI.BEZIER); p.setTemporalEaseAtKey(idx, mk(0, infl), mk(0, 16.667)); }
    else if (ease === "easy_out") { p.setInterpolationTypeAtKey(idx, KI.BEZIER, KI.BEZIER); p.setTemporalEaseAtKey(idx, mk(0, 16.667), mk(0, infl)); }
};

AE.def("property.keyframe", function (a) {
    var l = AE.getLayer(AE.getComp(a.comp), a.layer);
    var p = AE.leaf(AE.getProp(l, a.property));
    var i, k, idx;
    if (a.clear) { for (i = p.numKeys; i >= 1; i--) p.removeKey(i); }
    for (i = 0; i < a.keys.length; i++) {
        k = a.keys[i];
        p.setValueAtTime(k.time, AE.coerce(p, k.value));
        if (k.ease) { idx = p.nearestKeyIndex(k.time); AE.easeSet(p, idx, k.ease, k.influence); }
    }
    return { name: p.name, numKeys: p.numKeys };
});

AE.def("property.expression", function (a) {
    var l = AE.getLayer(AE.getComp(a.comp), a.layer);
    var p = AE.leaf(AE.getProp(l, a.property));
    if (!p.canSetExpression) AE.fail("UNSUPPORTED", "'" + p.name + "' cannot hold an expression");
    p.expression = a.expression;
    if (a.enabled === false) p.expressionEnabled = false;
    var err = "";
    try { err = p.expressionError; } catch (e) { err = ""; }
    return { expression: p.expression, enabled: p.expressionEnabled, error: err || null };
});

// ----------------------------------------------------------------- effects

AE.def("effect.add", function (a) {
    var l = AE.getLayer(AE.getComp(a.comp), a.layer);
    var parade = l.property("ADBE Effect Parade");
    if (!parade) AE.fail("UNSUPPORTED", "this layer type cannot hold effects");
    var fx;
    try { fx = parade.addProperty(a.effect); }
    catch (e) { AE.fail("EFFECT_NOT_FOUND", "cannot add effect '" + a.effect + "'. Use a matchName (e.g. 'ADBE Gaussian Blur 2') or the exact display name."); }
    if (a.name) fx.name = a.name;
    var warnings = [];
    if (a.settings) AE.applySettings(fx, a.settings, warnings);
    return { index: fx.propertyIndex, name: fx.name, matchName: fx.matchName, warnings: warnings };
});

AE.findEffect = function (l, ref) {
    var parade = l.property("ADBE Effect Parade");
    var i;
    if (typeof ref === "number") {
        if (!parade || ref < 1 || ref > parade.numProperties) AE.fail("NOT_FOUND", "effect index " + ref + " out of range");
        return parade.property(ref);
    }
    for (i = 1; parade && i <= parade.numProperties; i++) if (parade.property(i).name === ref) return parade.property(i);
    AE.fail("NOT_FOUND", "no effect named '" + ref + "' on '" + l.name + "'");
};

AE.def("effect.set", function (a) {
    var l = AE.getLayer(AE.getComp(a.comp), a.layer);
    var fx = AE.findEffect(l, a.effect);
    var warnings = [];
    if (a.enabled !== undefined) fx.enabled = a.enabled;
    if (a.settings) AE.applySettings(fx, a.settings, warnings);
    return { name: fx.name, warnings: warnings };
});

AE.def("effect.remove", function (a) {
    var l = AE.getLayer(AE.getComp(a.comp), a.layer);
    var fx = AE.findEffect(l, a.effect);
    var n = fx.name;
    fx.remove();
    return { removed: n };
});

AE.def("effect.params", function (a) {
    var l = AE.getLayer(AE.getComp(a.comp), a.layer);
    var fx = AE.findEffect(l, a.effect);
    var out = [];
    var i, p, row;
    for (i = 1; i <= fx.numProperties; i++) {
        p = fx.property(i);
        row = { index: i, name: p.name, matchName: p.matchName };
        if (p.propertyType === PropertyType.PROPERTY) {
            row.value = AE.jsonValue(p);
            try { if (p.hasMin) row.min = p.minValue; if (p.hasMax) row.max = p.maxValue; } catch (e) { /* n/a */ }
        }
        out.push(row);
    }
    return { effect: fx.name, matchName: fx.matchName, params: out };
});

AE.LOOKS = {
    glow: function (k) { return [{ fx: "ADBE Glo2", set: { "Glow Threshold": 60, "Glow Radius": 40 * k, "Glow Intensity": 1 * k } }]; },
    drop_shadow: function (k) { return [{ fx: "ADBE Drop Shadow", set: { "Opacity": 127 * k, "Distance": 12 * k, "Softness": 20 * k } }]; },
    blur: function (k) { return [{ fx: "ADBE Gaussian Blur 2", set: { "Blurriness": 10 * k } }]; },
    brightness_contrast: function (k) { return [{ fx: "ADBE Brightness & Contrast 2", set: { "Contrast": 20 * k } }]; },
    cinematic: function (k) {
        return [
            { fx: "ADBE Brightness & Contrast 2", set: { "Brightness": -5 * k, "Contrast": 25 * k } },
            { fx: "ADBE Tint", set: { "Map Black To": [0.03, 0.07, 0.14], "Map White To": [1, 0.94, 0.84], "Amount to Tint": 18 * k } }
        ];
    }
};

AE.def("look.apply", function (a) {
    var l = AE.getLayer(AE.getComp(a.comp), a.layer);
    var parade = l.property("ADBE Effect Parade");
    if (!parade) AE.fail("UNSUPPORTED", "this layer type cannot hold effects");
    if (!AE.LOOKS.hasOwnProperty(a.look)) AE.fail("INVALID_ARGS", "unknown look '" + a.look + "'");
    var steps = AE.LOOKS[a.look](a.intensity === undefined ? 1 : a.intensity);
    var added = [];
    var warnings = [];
    var i, fx;
    for (i = 0; i < steps.length; i++) {
        try { fx = parade.addProperty(steps[i].fx); }
        catch (e) { warnings.push("effect '" + steps[i].fx + "' not available: " + e.message); continue; }
        added.push(fx.name);
        AE.applySettings(fx, steps[i].set, warnings);
    }
    return { look: a.look, added: added, warnings: warnings };
});

// ------------------------------------------------------- masks and markers

AE.def("mask.add", function (a) {
    var l = AE.getLayer(AE.getComp(a.comp), a.layer);
    var m = l.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
    var s = new Shape();
    s.vertices = a.vertices;
    s.closed = a.closed !== false;
    m.property("ADBE Mask Shape").setValue(s);
    if (a.name) m.name = a.name;
    if (a.feather !== undefined) m.property("ADBE Mask Feather").setValue([a.feather, a.feather]);
    if (a.opacity !== undefined) m.property("ADBE Mask Opacity").setValue(a.opacity);
    if (a.inverted) m.inverted = true;
    return { name: m.name, index: m.propertyIndex };
});

AE.def("marker.add", function (a) {
    var mv = new MarkerValue(a.comment || "");
    if (a.duration !== undefined) mv.duration = a.duration;
    var target;
    if (a.layer !== undefined) target = AE.getLayer(AE.getComp(a.comp), a.layer).property("Marker");
    else target = AE.getComp(a.comp).markerProperty;
    target.setValueAtTime(a.time, mv);
    return { numMarkers: target.numKeys };
});

// ------------------------------------------------------------------ render

AE.def("render.frame", function (a) {
    var c = AE.getComp(a.comp);
    var f = new File(a.path);
    if (!f.parent.exists) f.parent.create();
    if (typeof c.saveFrameToPng !== "function") AE.fail("UNSUPPORTED", "Comp.saveFrameToPng is not available in this After Effects version");
    c.saveFrameToPng(a.time === undefined ? c.time : a.time, f);
    // saveFrameToPng is asynchronous: the file appears shortly AFTER this returns.
    return { path: f.fsName, queued: true };
});

AE.def("render.queue_add", function (a) {
    var c = AE.getComp(a.comp);
    var item = app.project.renderQueue.items.add(c);
    if (a.renderTemplate) item.applyTemplate(a.renderTemplate);
    var om = item.outputModule(1);
    if (a.outputTemplate) om.applyTemplate(a.outputTemplate);
    var f = new File(a.path);
    if (!f.parent.exists) f.parent.create();
    om.file = f;
    return { index: item.index, output: om.file.fsName };
});

AE.def("render.queue_list", function () {
    var rq = app.project.renderQueue;
    var out = [];
    var i, it;
    for (i = 1; i <= rq.numItems; i++) {
        it = rq.item(i);
        out.push({ index: i, comp: it.comp.name, status: String(it.status), output: it.outputModule(1).file ? it.outputModule(1).file.fsName : null });
    }
    return out;
});

AE.def("render.queue_clear", function () {
    var rq = app.project.renderQueue;
    var i;
    for (i = rq.numItems; i >= 1; i--) rq.item(i).remove();
    return { cleared: true };
});

AE.def("render.start", function () {
    app.project.renderQueue.render();
    return AE.ops["render.queue_list"]({});
});

// ------------------------------------------------------------------- batch

AE.def("batch.run", function (a) {
    var out = [];
    var i, step, fn, ok = true;
    for (i = 0; i < a.operations.length; i++) {
        step = a.operations[i];
        fn = AE.ops[step.operation];
        try {
            if (!fn) AE.fail("UNKNOWN_OPERATION", "no such operation: " + step.operation);
            out.push({ operation: step.operation, ok: true, result: fn(step.args || {}) });
        } catch (e) {
            ok = false;
            out.push({ operation: step.operation, ok: false, error: AE.describeError(e) });
            if (a.stopOnError !== false) break;
        }
    }
    return { ok: ok, completed: out.length, total: a.operations.length, results: out };
});
