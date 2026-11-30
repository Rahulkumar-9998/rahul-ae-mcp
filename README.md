# ae-mcp

An MCP server that lets an AI assistant drive Adobe After Effects (tested on 2025, Windows).
Original implementation; no code from other projects.

## How it works

```
MCP client --stdio--> ae-mcp (Node) --request-<id>.json--> mailbox --> After Effects (ExtendScript)
                                    <--response-<id>.json--
```

* The mailbox is `%TEMP%\ae-mcp\runtime`. Each call is its own request/response file pair, matched by id,
  so overlapping calls can never read each other's answers. A request is deleted the moment AE reads it,
  so it can never run twice.
* Arguments are validated with zod **before** AE is contacted, and are passed as data, never pasted into script text.
* Every call runs in **one undo group**: a single Ctrl+Z reverts it (`batch.run` is also one step).
* Two ways to reach AE:
  * **Push (default, zero setup):** launches `AfterFX.exe -r jsx/dispatcher.jsx` per call (~1.7 s each).
  * **Resident agent (optional, faster):** `node dist/index.js install-agent` once; AE then polls the mailbox itself.

## Requirements

* Windows, After Effects 2024-2026 (set `AE_MCP_EXE` if it is not in `C:\Program Files\Adobe`)
* Node 20+ (build and run; your `node` on PATH may be older: use the full path to a newer one)
* AE preference **Scripting & Expressions > Allow Scripts to Write Files and Access Network** = ON
* After Effects must already be running with no modal dialog open

## Install

```powershell
cd D:\OTHER_FOLDERS\Claude\MCP\ae-mcp
npm install
npm run build
```

Register with your client (adjust the Node path; nvm's v22 is used here):

```json
{
  "mcpServers": {
    "aftereffects": {
      "command": "C:\\Users\\RK114187\\AppData\\Roaming\\nvm\\v22.23.5\\node.exe",
      "args": ["D:\\OTHER_FOLDERS\\Claude\\MCP\\ae-mcp\\dist\\index.js"]
    }
  }
}
```

Claude Code: `claude mcp add aftereffects -- "C:\Users\RK114187\AppData\Roaming\nvm\v22.23.5\node.exe" "D:\OTHER_FOLDERS\Claude\MCP\ae-mcp\dist\index.js"`

## Tools

| Tool | Purpose |
|---|---|
| `ae_context` | Connection status, AE version, project, active comp, selection. Call first. |
| `ae_catalog` | List operations, or show one operation's full JSON schema. |
| `ae_do` | Run any operation by name (validated, one undo step). `batch.run` runs many as one step. |
| `ae_render_frame` | Render a frame and return it as an image so the AI can check its own work. |
| `ae_create_comp`, `ae_add_text`, `ae_animate`, `ae_apply_look` | Friendly shortcuts for common jobs. |

Operations (`ae_catalog` has the schemas): `comp.*`, `layer.*` (text, solid, null, shape, camera, light, footage,
set, move, duplicate, delete), `property.*` (get, set, keyframe with easing, expression), `effect.*`, `look.apply`
(glow, drop_shadow, blur, brightness_contrast, cinematic), `mask.add`, `marker.add`, `item.*`, `footage.import`,
`project.*` (info, save, open, undo, redo), `render.*` (frame, queue), `batch.run`, `eval.run`.

Conventions: seconds, pixels, colors as `'#RRGGBB'` or `[r,g,b]` floats, layers 1-based. Property paths accept
shortcuts (`'position'`, `'opacity'`) or arrays of names/matchNames (matchNames work in every UI language).

## Safety switches (environment variables in the client config)

| Variable | Effect |
|---|---|
| `AE_MCP_READONLY=1` | Only read operations are allowed. |
| `AE_MCP_ALLOW_CATEGORIES=layer,property` | Only those categories are allowed. |
| `AE_MCP_ENABLE_EVAL=1` | Enables `eval.run` (arbitrary ExtendScript, full AE authority). Off by default. |
| `AE_MCP_EXE` | Full path to `AfterFX.exe`. |

The mailbox is a trust boundary: anyone who can write there can run code inside AE. It lives in your per-user temp
folder; tools refuse to write output files inside it.

## Resident agent

```powershell
node dist/index.js install-agent      # writes a stub into %APPDATA%\Adobe\After Effects\<ver>\Scripts\Startup
node dist/index.js agent-status
node dist/index.js uninstall-agent
```
Restart AE after installing. Script changes in `jsx/` need an AE restart to take effect once the agent is loaded.

## Known limits

* One After Effects instance at a time.
* `render.frame` is asynchronous in AE; `ae_render_frame` waits for the file, `ae_do render.frame` does not.
* `render.start` blocks AE until the queue finishes. Use a long `timeoutMs`.
* A modal dialog in AE blocks all scripts; calls then time out with a hint.
* Windows first. macOS would need a launcher for the push path (the agent path is portable).

## Develop

```powershell
npm test                 # unit tests (mock transport, no AE needed)
npm run lint:jsx         # ES3 guard for the ExtendScript files
node scripts/live-smoke.mjs          # needs AE running
node scripts/mcp-client-smoke.mjs    # full stdio round trip, needs AE running
```
Keep `jsx/*.jsx` ASCII-only and ES3 (no let/const, arrows, template strings, native JSON).
