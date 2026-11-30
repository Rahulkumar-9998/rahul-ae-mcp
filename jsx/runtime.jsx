// ae-mcp runtime (ExtendScript / ES3: no let/const, no arrow functions, no JSON).
// Shared by the push dispatcher and the resident agent.
//
// Mailbox contract (all files are UTF-8 JSON):
//   request-<id>.json   { id, kind: "op"|"eval", op, args, code, label, undo }
//   response-<id>.json  { id, ok, result, error:{code,message,line}, logs }
// A request is DELETED the moment it is read, so a request can never run twice.
// Responses are written to a temp name and renamed, so Node never reads a
// half-written file.

#include "json.jsx"

var AE = { ops: {}, meta: {} };

AE.mailboxDir = function () {
    var f = new Folder(Folder.temp.fsName + "/ae-mcp/runtime");
    if (!f.exists) f.create();
    return f;
};

AE.readText = function (file) {
    file.encoding = "UTF-8";
    if (!file.open("r")) throw new Error("cannot open " + file.fsName);
    var s = file.read();
    file.close();
    return s;
};

AE.writeText = function (file, text) {
    file.encoding = "UTF-8";
    file.lineFeed = "Unix";
    if (!file.open("w")) throw new Error("cannot write " + file.fsName);
    file.write(text);
    file.close();
};

AE.writeResponse = function (dir, id, obj) {
    var tmp = new File(dir.fsName + "/response-" + id + ".tmp");
    AE.writeText(tmp, AEJSON.stringify(obj));
    tmp.rename("response-" + id + ".json");
};

AE.describeError = function (e) {
    var o = { code: "JSX_THROW", message: "error", line: null };
    try {
        if (e === null || e === undefined) { o.message = "unknown error"; return o; }
        if (typeof e === "string") { o.message = e; return o; }
        o.message = (e.message === undefined || e.message === "") ? String(e) : String(e.message);
        if (e.aeCode) o.code = String(e.aeCode);
        if (e.line !== undefined) o.line = e.line;
    } catch (x) { /* keep defaults */ }
    return o;
};

// Throw an error the Node side can classify.
AE.fail = function (code, message) {
    var e = new Error(message);
    e.aeCode = code;
    throw e;
};

// Run one request object and return the response object.
AE.execute = function (req) {
    var logs = [];
    var log = function (m) { logs.push(String(m)); };
    AE.log = log;
    var useUndo = req.undo !== false;
    var suppressed = false;
    var resp = { id: req.id, ok: true, result: null, error: null, logs: logs };

    try {
        if (useUndo) app.beginUndoGroup(req.label || "AE MCP");
        if (req.suppress !== false && typeof app.beginSuppressDialogs === "function") {
            try { app.beginSuppressDialogs(); suppressed = true; } catch (e0) { /* optional */ }
        }
        if (req.kind === "op") {
            var fn = AE.ops[req.op];
            if (!fn) AE.fail("UNKNOWN_OPERATION", "no such operation in AE runtime: " + req.op);
            resp.result = fn(req.args || {});
        } else if (req.kind === "eval") {
            var f = new Function("payload", "log", "AE", req.code);
            resp.result = f(req.args, log, AE);
        } else {
            AE.fail("DISPATCH", "unknown request kind: " + req.kind);
        }
        if (resp.result === undefined) resp.result = null;
    } catch (e) {
        resp.ok = false;
        resp.result = null;
        resp.error = AE.describeError(e);
    }
    try { if (suppressed) app.endSuppressDialogs(false); } catch (e1) { /* ignore */ }
    try { if (useUndo) app.endUndoGroup(); } catch (e2) { /* ignore */ }
    return resp;
};

// Consume one request file and answer it. Returns true if a request was served.
AE.serveFile = function (reqFile, dir) {
    var name = reqFile.name; // request-<id>.json
    var id = name.replace(/^request-/, "").replace(/\.json$/, "");
    var text = null;
    try {
        text = AE.readText(reqFile);
    } catch (e) { return false; }
    try { reqFile.remove(); } catch (e2) { /* consumed-on-read best effort */ }

    var req;
    try {
        req = AEJSON.parse(text);
        req.id = id; // trust the filename, not the body
    } catch (e3) {
        AE.writeResponse(dir, id, { id: id, ok: false, result: null,
            error: { code: "DISPATCH", message: "unparseable request: " + e3.message }, logs: [] });
        return true;
    }
    var resp;
    try { resp = AE.execute(req); }
    catch (e4) { resp = { id: id, ok: false, result: null, error: AE.describeError(e4), logs: [] }; }
    AE.writeResponse(dir, id, resp);
    return true;
};

// Oldest pending request in a directory, or null.
AE.oldestRequest = function (dir) {
    var files = dir.getFiles("request-*.json");
    if (!files || files.length === 0) return null;
    var best = null;
    var i;
    for (i = 0; i < files.length; i++) {
        if (!(files[i] instanceof File)) continue;
        if (best === null || files[i].modified < best.modified) best = files[i];
    }
    return best;
};
