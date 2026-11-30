// What this server may do to the project. Read from the environment on every
// call so tests (and users restarting the server) get predictable behaviour.
//
//   AE_MCP_READONLY=1          nothing may modify the project
//   AE_MCP_ALLOW_CATEGORIES=a,b  only these operation categories are allowed
//   AE_MCP_ENABLE_EVAL=1       opt in to eval.run (arbitrary ExtendScript)
//
// eval.run is code execution with the full authority of the AE process (file
// access, system.callSystem). It is off by default and never available in
// read-only mode.

export interface PolicyTarget {
  name: string;
  category: string;
  readOnly: boolean;
}

export interface Denial {
  message: string;
  hint: string;
}

export const readOnlyMode = (): boolean => process.env.AE_MCP_READONLY === "1";
export const evalEnabled = (): boolean => !readOnlyMode() && process.env.AE_MCP_ENABLE_EVAL === "1";

export function allowedCategories(): Set<string> | null {
  const raw = process.env.AE_MCP_ALLOW_CATEGORIES?.trim();
  if (!raw) return null;
  const set = new Set(raw.split(",").map((s) => s.trim()).filter(Boolean));
  return set.size > 0 ? set : null;
}

export function denyOperation(op: PolicyTarget): Denial | null {
  if (op.category === "eval" && !evalEnabled()) {
    return {
      message: "eval.run is disabled on this server",
      hint: "Set AE_MCP_ENABLE_EVAL=1 (and unset AE_MCP_READONLY) to allow arbitrary ExtendScript, or use a dedicated operation from ae_catalog.",
    };
  }
  if (readOnlyMode() && !op.readOnly) {
    return {
      message: `'${op.name}' modifies the project and AE_MCP_READONLY=1 is set`,
      hint: "Unset AE_MCP_READONLY to allow changes, or use a read-only operation.",
    };
  }
  const allowed = allowedCategories();
  if (allowed && !allowed.has(op.category)) {
    return {
      message: `category '${op.category}' is not in AE_MCP_ALLOW_CATEGORIES`,
      hint: `Allowed: ${[...allowed].sort().join(", ")}`,
    };
  }
  return null;
}
