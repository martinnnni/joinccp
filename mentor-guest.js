import { guestLimitMessage, mentorErrorPayload } from "./mentor-errors.js";

export const GUEST_QUESTION_LIMIT = 10;
export const DEFAULT_GUEST_IP_DAILY_LIMIT = 30;
export const guestDevice = request => /(?:^|;\s*)device=([a-f0-9]{32})(?:;|$)/.exec(request.headers.get("cookie") || "")?.[1] || "";
export function guestCookie(device) { return "device=" + device + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=31536000"; }
const failure = (code, status, extra = {}, headers = {}) => new Response(JSON.stringify({ ...mentorErrorPayload(code), ...extra }), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
});
const shanghaiDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const limitResponse = message => new Response(JSON.stringify({ ok: true, answer: message, sources: [], route: "guest_limit", limitExceeded: true }), {
  status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

export async function withGuestQuota(request, env, answer) {
  const device = guestDevice(request);
  if (!device) {
    const nonce = crypto.randomUUID().replaceAll("-", "");
    return failure("M-111", 400, {}, { "set-cookie": guestCookie(nonce) });
  }
  // 同时校验 Cookie 终身限额（10 次）与来源 IP 每日限额，防止通过清空 Cookie 无限刷接口。
  const key = "mentor-lifetime:" + device;
  const ip = String(request.headers.get("cf-connecting-ip") || request.headers.get("x-real-ip") || "local").trim().slice(0, 80);
  const ipDailyLimit = Math.max(1, Number(env.GUEST_IP_DAILY_LIMIT) || DEFAULT_GUEST_IP_DAILY_LIMIT);
  const today = shanghaiDay();
  const ipKey = "mentor-ip:" + today + ":" + ip;

  const reserved = await env.DB.prepare("INSERT INTO guest_usage(device_key,day,count) VALUES(?,'lifetime',1) ON CONFLICT(device_key) DO UPDATE SET count=guest_usage.count+1 WHERE guest_usage.count<? RETURNING count")
    .bind(key, GUEST_QUESTION_LIMIT).first();
  if (!reserved) return limitResponse(guestLimitMessage);

  const ipReserved = await env.DB.prepare("INSERT INTO guest_usage(device_key,day,count) VALUES(?,?,1) ON CONFLICT(device_key) DO UPDATE SET count=guest_usage.count+1 WHERE guest_usage.count<? RETURNING count")
    .bind(ipKey, today, ipDailyLimit).first();
  if (!ipReserved) {
    await env.DB.prepare("UPDATE guest_usage SET count=MAX(0,count-1) WHERE device_key=?").bind(key).run();
    return limitResponse("当前网络今日未登录查询次数已达上限，请登录后继续使用。");
  }

  let succeeded = false;
  try {
    const response = await answer();
    succeeded = response.ok;
    return response;
  } finally {
    if (!succeeded) {
      await env.DB.prepare("UPDATE guest_usage SET count=MAX(0,count-1) WHERE device_key=?").bind(key).run();
      await env.DB.prepare("UPDATE guest_usage SET count=MAX(0,count-1) WHERE device_key=?").bind(ipKey).run();
    }
  }
}
