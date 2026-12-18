import assert from "node:assert/strict";
import { solveChallenge } from "altcha-lib";
import { deriveKey } from "altcha-lib/algorithms/web/pbkdf2";
import worker from "../worker.js";

export const device = "device=" + "a".repeat(32);
export async function solveCaptcha(env, purpose) {
  const origin = "https://cauc.pw";
  const response = await worker.fetch(new Request(origin + "/api/auth/captcha", {
    method: "POST", headers: { origin, cookie: device, "content-type": "application/json" },
    body: JSON.stringify({ purpose })
  }), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const { challenge } = await response.json();
  return { challenge, solution: await solveChallenge({ challenge, deriveKey }) };
}
