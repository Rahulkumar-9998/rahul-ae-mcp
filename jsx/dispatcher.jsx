// PUSH path: launched by `AfterFX.exe -r dispatcher.jsx`. Serves the single
// oldest pending request in the mailbox, then exits. Used only when the
// resident agent (agent.jsx) is not running.

#include "runtime.jsx"
#include "ops.jsx"

(function () {
    var dir = AE.mailboxDir();
    try {
        AE.writeText(new File(dir.fsName + "/dispatcher_start.txt"), new Date().toString());
    } catch (e) { /* diagnostic only */ }
    var req = AE.oldestRequest(dir);
    if (req) AE.serveFile(req, dir);
})();
