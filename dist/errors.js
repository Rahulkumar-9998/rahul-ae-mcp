const RETRYABLE = new Set(["TIMEOUT", "TRANSPORT"]);
export function errorResult(code, message, extra = {}) {
    const error = { code, message, retryable: RETRYABLE.has(code), ...extra };
    return { isError: true, content: [{ type: "text", text: JSON.stringify({ ok: false, error }) }] };
}
export function okResult(data) {
    return { content: [{ type: "text", text: JSON.stringify({ ok: true, ...data }) }] };
}
//# sourceMappingURL=errors.js.map