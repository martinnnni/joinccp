import { guestLimitMessage, mentorErrorPayload } from "./mentor-errors.js";

export const GUEST_QUESTION_LIMIT = 10;
export const guestDevice = request => /(?:^|;\s*)device=([a-f0-9]{32})(?:;|$)/.exec(request.headers.get("cookie") || "")?.[1] || "";
export function guestCookie(device) { return "device=" + device + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=31536000"; }
const failure = (code, status, extra = {}, headers = {}) => new Response(JSON.stringify({ ...mentorErrorPayload(code), ...extra }), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
});

export async function withGuestQuota(request, env, answer) {
  const device = guestDevice(request);
  if (!device) {
    const nonce = crypto.randomUUID().replaceAll("-", "");
    return failure("M-111", 400, {}, { "set-cookie": guestCookie(nonce) });
  }
  // This namespace is lifetime-per-cookie, separate from the former daily/IP quota.
  const key = "mentor-lifetime:" + device;
  // Reserve one slot atomically before invoking the model. Concurrent requests
  // cannot all read the same old count and exceed ten successful replies.
  const reserved = await env.DB.prepare("INSERT INTO guest_usage(device_key,day,count) VALUES(?,'lifetime',1) ON CONFLICT(device_key) DO UPDATE SET count=guest_usage.count+1 WHERE guest_usage.count<? RETURNING count")
    .bind(key, GUEST_QUESTION_LIMIT).first();
  if (!reserved) return new Response(JSON.stringify({ ok: true, answer: guestLimitMessage, sources: [], route: "guest_limit", limitExceeded: true }), {
    status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
  let succeeded = false;
  try {
    const response = await answer();
    succeeded = response.ok;
    return response;
  } finally {
    if (!succeeded) await env.DB.prepare("UPDATE guest_usage SET count=MAX(0,count-1) WHERE device_key=?").bind(key).run();
  }
}
