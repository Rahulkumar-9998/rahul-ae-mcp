#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { agentStatus, installAgent, uninstallAgent } from "./agent-install.js";
import { allowedCategories, evalEnabled, readOnlyMode } from "./policy.js";
import { INSTRUCTIONS, registerTools } from "./tools.js";
import { Transport } from "./transport.js";
function flag(args, name) {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
}
async function cli(cmd, args) {
    const opts = { dir: flag(args, "--dir"), ae: flag(args, "--ae") };
    if (cmd === "install-agent") {
        const files = await installAgent(opts);
        console.log(`Installed the After Effects agent stub:\n${files.map((f) => "  " + f).join("\n")}\nRestart After Effects to load it.`);
    }
    else if (cmd === "uninstall-agent") {
        const files = await uninstallAgent(opts);
        console.log(files.length ? `Removed:\n${files.map((f) => "  " + f).join("\n")}` : "Nothing to remove.");
    }
    else if (cmd === "agent-status") {
        for (const r of await agentStatus(opts))
            console.log(`${r.installed ? (r.current ? "ok     " : "STALE  ") : "absent "} ${r.file}`);
        const status = await new Transport().status();
        console.log(`\nlive agent: ${status.agent.alive ? "yes" : "no"}  AE running: ${status.aeRunning ? "yes" : "no"}  mode: ${status.mode}`);
    }
    else {
        console.error(`unknown command '${cmd}'. Commands: install-agent, uninstall-agent, agent-status [--dir <path>] [--ae <major>]`);
        process.exitCode = 1;
    }
}
async function main() {
    const [cmd, ...rest] = process.argv.slice(2);
    if (cmd)
        return cli(cmd, rest);
    const server = new McpServer({ name: "ae-mcp", version: "0.1.0" }, { instructions: INSTRUCTIONS });
    const transport = new Transport();
    registerTools(server, transport);
    await server.connect(new StdioServerTransport());
    const cats = allowedCategories();
    console.error(`[ae-mcp] ready. readOnly=${readOnlyMode()} eval=${evalEnabled()} categories=${cats ? [...cats].join(",") : "all"}`);
}
main().catch((e) => {
    console.error("[ae-mcp] fatal:", e);
    process.exit(1);
});
//# sourceMappingURL=index.js.map