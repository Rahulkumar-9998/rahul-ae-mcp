// Minimal JSON for ExtendScript (ES3 has no JSON object).
// stringify: tolerant serializer, never throws on odd host objects.
// parse: validates the text against the JSON grammar BEFORE eval'ing it, so a
// tampered request file cannot smuggle code in through the parser.
// NOTE: keep this file pure ASCII and free of regex literals containing
// U+2028/U+2029 - ExtendScript treats them as line breaks and fails to parse.

var AEJSON = (function () {
    var BS = String.fromCharCode(92); // backslash
    var DQ = String.fromCharCode(34); // double quote

    function hex4(n) {
        return ("0000" + n.toString(16)).slice(-4);
    }

    function quote(s) {
        var str = String(s);
        var out = DQ;
        var i, c, code;
        for (i = 0; i < str.length; i++) {
            c = str.charAt(i);
            code = str.charCodeAt(i);
            if (code === 34) out += BS + DQ;
            else if (code === 92) out += BS + BS;
            else if (code === 10) out += BS + "n";
            else if (code === 13) out += BS + "r";
            else if (code === 9) out += BS + "t";
            else if (code < 32 || code === 8232 || code === 8233) out += BS + "u" + hex4(code);
            else out += c;
        }
        return out + DQ;
    }

    function ser(v, depth) {
        if (depth > 30) return "null";
        if (v === null || v === undefined) return "null";
        var t = typeof v;
        if (t === "string") return quote(v);
        if (t === "number") return isFinite(v) ? String(v) : "null";
        if (t === "boolean") return v ? "true" : "false";
        if (t === "function") return "null";
        var out = [];
        var i;
        if (v instanceof Array) {
            for (i = 0; i < v.length; i++) out.push(ser(v[i], depth + 1));
            return "[" + out.join(",") + "]";
        }
        if (t === "object") {
            var k;
            for (k in v) {
                try {
                    if (typeof v[k] === "function") continue;
                    out.push(quote(k) + ":" + ser(v[k], depth + 1));
                } catch (e) {
                    // host object property that throws on read: skip it
                }
            }
            return "{" + out.join(",") + "}";
        }
        return "null";
    }

    function parse(text) {
        var s = String(text);
        s = s.split(String.fromCharCode(65279)).join("");
        s = s.split(String.fromCharCode(8232)).join(" ");
        s = s.split(String.fromCharCode(8233)).join(" ");
        var probe = s
            .replace(/\\(?:["\\\/bfnrt]|u[0-9a-fA-F]{4})/g, "@")
            .replace(/"[^"\\\n\r]*"|true|false|null|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?/g, "]")
            .replace(/(?:^|:|,)(?:\s*\[)+/g, "");
        if (!/^[\],:{}\s]*$/.test(probe)) throw new Error("Invalid JSON");
        return eval("(" + s + ")");
    }

    return { stringify: function (v) { return ser(v, 0); }, parse: parse };
})();
