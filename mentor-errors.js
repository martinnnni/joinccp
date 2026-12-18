// Public failures expose a stable code and reporting guidance, never diagnostics.
export const guestLimitMessage = "未登录仅限十次对话，请登录后继续使用。";
const codes = new Set([100,101,102,103,104,105,106,107,108,109,110,111,112,113,115].map(n => `M-${n}`));
export function isAssistantPath(path) {
  return /^\/api\/(?:mentor(?:\/|$)|office\/|agent\/)/.test(path);
}
export function mentorErrorCode(error, status = error?.status) {
  const supplied = typeof error === "string" ? error : error?.code;
  if (codes.has(supplied)) return supplied;
  return ({ 400: "M-107", 401: "M-109", 403: "M-108", 404: "M-115", 409: "M-113", 413: "M-112", 429: "M-103" })[status] || "M-105";
}
export function mentorErrorText(error, status) {
  const code = mentorErrorCode(error, status);
  if (code === "M-110") return guestLimitMessage;
  return "错误代码 " + code + "。请将错误代码报告给辅导员和支持团队";
}
export function mentorActionErrorText(error) {
  if(error?.status===409)return "这份操作预览已失效，或相关信息已变化。请重新生成预览并确认。";
  return mentorErrorText(error);
}
export function mentorErrorPayload(error, status) {
  return { ok: false, error: mentorErrorText(error, status), code: mentorErrorCode(error, status) };
}
