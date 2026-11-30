import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export type ErrorCode =
  | "TIMEOUT"
  | "AE_NOT_RUNNING"
  | "AE_NOT_FOUND"
  | "TRANSPORT"
  | "JSX_THROW"
  | "DISPATCH"
  | "INVALID_ARGS"
  | "UNKNOWN_OPERATION"
  | "FORBIDDEN";

export interface ErrorInfo {
  code: ErrorCode | string;
  message: string;
  retryable?: boolean;
  hint?: string;
  details?: unknown;
}

const RETRYABLE = new Set(["TIMEOUT", "TRANSPORT"]);

export function errorResult(code: ErrorCode | string, message: string, extra: Partial<ErrorInfo> = {}): CallToolResult {
  const error: ErrorInfo = { code, message, retryable: RETRYABLE.has(code), ...extra };
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ ok: false, error }) }] };
}

export function okResult(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify({ ok: true, ...data }) }] };
}
