import { isIP } from "node:net";
import { readFileSync } from "node:fs";

export const regionWarning = "行为已被记录。请使用中国大陆网络环境访问！";
export const regionWarningEnglish = "This access attempt has been logged. Please access this site using a network in mainland China.";
export const regionAllowedIps = ["103.85.24.220"];
export function addressNumber(address) {
  const family = isIP(address);
  if (family === 4) return { family, value: address.split(".").reduce((n, part) => (n << 8n) + BigInt(part), 0n) };
  if (family !== 6) return null;
  let value = address.toLowerCase();
  if (value.includes(".")) value = value.replace(/(\d+\.\d+\.\d+\.\d+)$/, tail => {
    const number = addressNumber(tail).value;
    return (number >> 16n).toString(16) + ":" + (number & 65535n).toString(16);
  });
  const halves = value.split("::");
  const left = halves[0].split(":").filter(Boolean), right = (halves[1] || "").split(":").filter(Boolean);
  const groups = halves.length === 2 ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right] : left;
  const number = groups.reduce((n, part) => (n << 16n) + BigInt("0x" + part), 0n);
  return number >> 32n === 65535n ? { family: 4, value: number & 0xffffffffn } : { family, value: number };
}
export function compileMainlandRanges(data) {
  if (data?.country !== "CN" || !Array.isArray(data.v4) || !Array.isArray(data.v6) || !data.v4.length || !data.v6.length) throw Error("Invalid mainland IP database");
  const parse = (rows, digits) => {
    let last = -1n;
    return rows.map(row => {
      if (!Array.isArray(row) || row.length !== 2 || row.some(value => typeof value !== "string" || !new RegExp("^[a-f0-9]{" + digits + "}$").test(value))) throw Error("Invalid IP range");
      const start = BigInt("0x" + row[0]), end = BigInt("0x" + row[1]);
      if (start > end || start <= last) throw Error("IP ranges must be sorted and non-overlapping");
      last = end; return [start, end];
    });
  };
  const ranges = { 4: parse(data.v4, 8), 6: parse(data.v6, 32) };
  return address => {
    const parsed = addressNumber(address);
    if (!parsed) return false;
    const rows = ranges[parsed.family];
    let low = 0, high = rows.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1, [start, end] = rows[middle];
      if (parsed.value < start) high = middle - 1;
      else if (parsed.value > end) low = middle + 1;
      else return true;
    }
    return false;
  };
}
export function loadMainlandGate(path = new URL("./geo/cn-ranges.json", import.meta.url), allowIps = process.env.GEOFENCE_ALLOW_IPS) {
  let matches;
  try { matches = compileMainlandRanges(JSON.parse(readFileSync(path, "utf8"))); }
  catch (error) {
    console.error("Mainland IP database unavailable; denying public access", error.message);
    matches = () => false;
  }
  // Local-only maintenance remains possible. Public proxy headers are overwritten
  // by Caddy, so Internet requests cannot claim to be loopback clients.
  // 优先读取环境变量 GEOFENCE_ALLOW_IPS，未设置时兼容已有例外配置。
  const configured = allowIps === undefined
    ? regionAllowedIps
    : String(allowIps).split(",").map(item => item.trim()).filter(Boolean);
  const exceptions = configured.map(addressNumber).filter(Boolean);
  return address => {
    if (["127.0.0.1", "::1"].includes(address)) return true;
    const parsed = addressNumber(address);
    return !!parsed && (exceptions.some(ip => ip.family === parsed.family && ip.value === parsed.value) || matches(address));
  };
}
export function regionBlockedResponse() {
  return new Response(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>访问限制 / Access Restricted</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#fff7f7;color:#b42332;font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif}main{max-width:650px;width:100%;padding:clamp(28px,6vw,56px);background:white;border:1px solid #edb9bf;border-radius:16px;text-align:center;box-shadow:0 12px 40px -20px #9f203033}h1{margin:0;font-size:clamp(22px,4vw,28px);line-height:1.6;overflow-wrap:anywhere}p{margin:20px 0 0;color:#a12432;font-size:16px;line-height:1.8}a{color:inherit;text-underline-offset:3px}footer{margin-top:28px;font-size:11px;color:#88787c}</style></head><body><main role="alert"><h1>${regionWarning}</h1><p lang="en">${regionWarningEnglish}</p><footer>IP Geolocation by <a href="https://db-ip.com/" rel="noreferrer">DB-IP</a></footer></main></body></html>`, {
    status: 403, headers: {
      "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer"
    }
  });
}
export function regionDeniedAudit(ip, method, url, now = new Date()) {
  // Drop query parameters: they can carry tokens or other sensitive data.
  let path = "/";
  try { path = new URL(url, "http://localhost").pathname; } catch { path = "[invalid path]"; }
  return { event: "mainland_access_denied", time: now.toISOString(), ip, method,
    path: path.replace(/[\u0000-\u001f\u007f]/g, "").slice(0,512), status: 403, reason: "non_mainland_or_unknown" };
}
