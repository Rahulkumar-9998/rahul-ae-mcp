// PULL path: resident agent, loaded at After Effects launch from a stub in the
// user's Scripts/Startup folder (see `ae-mcp install-agent`).
//
// Every 250 ms it serves at most one request from <mailbox>/agent/ and keeps a
// heartbeat file fresh so the Node side knows the agent is alive. While a
// script runs, AE's scheduler does not tick, so the heartbeat is marked
// busy=true around each request.
//
// SECURITY: write access to the mailbox == code execution inside AE. The
// mailbox lives under the per-user temp folder; do not point it at a shared
// location.

#include "runtime.jsx"
#include "ops.jsx"

(function () {
    if ($.global.AE_MCP_AGENT_LOADED) return;
    $.global.AE_MCP_AGENT_LOADED = true;

    var root = AE.mailboxDir();
    var dir = new Folder(root.fsName + "/agent");
    if (!dir.exists) dir.create();
    var hbFile = new File(dir.fsName + "/heartbeat.json");
    var lastBeat = 0;

    function beat(busy) {
        try {
            AE.writeText(hbFile, AEJSON.stringify({
                ts: new Date().getTime(),
                busy: busy === true,
                version: app.version,
                project: (app.project && app.project.file) ? app.project.file.fsName : null
            }));
            lastBeat = new Date().getTime();
        } catch (e) { /* ignore */ }
    }

    $.global.AE_MCP_AGENT_TICK = function () {
        try {
            var req = AE.oldestRequest(dir);
            if (req) {
                beat(true);
                AE.serveFile(req, dir);
                beat(false);
            } else if (new Date().getTime() - lastBeat > 1000) {
                beat(false);
            }
        } catch (e) { /* keep the scheduler task alive */ }
    };

    beat(false);
    app.scheduleTask("AE_MCP_AGENT_TICK()", 250, true);
})();
