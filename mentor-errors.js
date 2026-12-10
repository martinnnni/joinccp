// Public responses contain a stable code only. Diagnostic messages stay server-side.
const codes = new Set([100,101,102,103,104,105,106,107,108,109,110,111,112,113,115].map(n => `M-${n}`));
export function isAssistantPath(path) {
  return /^\/api\/(?:mentor(?:\/|$)|office\/|agent\/)/.test(path);
}
export function mentorErrorCode(error, status = error?.status) {
  const supplied = typeof error === "string" ? error : error?.code;
  if (codes.has(supplied)) return supplied;
  return ({ 400: "M-107", 401: "M-109", 403: "M-108", 404: "M-115", 409: "M-113", 413: "M-112", 429: "M-103" })[status] || "M-105";
}
export function mentorErrorText(error, status) { return "错误代码 " + mentorErrorCode(error, status); }
export function mentorErrorPayload(error, status) {
  return { ok: false, error: mentorErrorText(error, status), code: mentorErrorCode(error, status) };
}
