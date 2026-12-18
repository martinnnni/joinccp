import { solveChallenge } from "altcha-lib";
import { deriveKey as webKey } from "altcha-lib/algorithms/web/pbkdf2";
import { pbkdf2Sha256 } from "./pbkdf2.js";

// Older embedded browsers use the same fallback as the password form.
async function deriveKey(parameters, salt, password) {
  if (globalThis.crypto?.subtle) return webKey(parameters, salt, password);
  return { derivedKey: pbkdf2Sha256(password, salt, parameters.cost, parameters.keyLength) };
}

export function authCaptcha({ make, api, purpose, report }) {
  const label = make("span", { "aria-live": "polite" });
  const button = make("button", { className: "auth-captcha", type: "button", title: "人机验证" },
    make("span", { className: "captcha-mark", "aria-hidden": "true" }), label);
  let proof, timer, deadline;
  function show(state, text) {
    button.dataset.state = state;
    button.disabled = state === "busy" || state === "ready";
    label.textContent = text;
  }
  function reset(expired = false) {
    clearTimeout(timer);
    proof = null;
    show("idle", expired ? "重新验证" : "点击验证");
  }
  reset();
  button.addEventListener("click", async () => {
    report("");
    show("busy", "验证中…");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const start = Date.now();
      const { challenge, lifetime } = await api("/api/auth/captcha", {
        method: "POST", body: JSON.stringify({ purpose }), signal: controller.signal
      });
      const solution = await solveChallenge({ challenge, deriveKey, controller, timeout: 12000 });
      if (!solution || controller.signal.aborted) throw new Error();
      // Use elapsed time so a wrong device clock does not invalidate a fresh challenge.
      deadline = start + (lifetime - 5) * 1000;
      proof = { challenge, solution };
      timer = setTimeout(() => reset(true), deadline - Date.now());
      report("");
      show("ready", "验证通过");
    } catch (error) {
      reset(true);
      report(error.status ? error.message : "验证未完成，请检查网络后重试。");
    } finally {
      clearTimeout(timeout);
    }
  });
  return {
    button, reset,
    read() {
      if (proof && Date.now() < deadline) return proof;
      if (proof) reset(true);
      if (button.disabled) throw new Error("正在验证，请稍候。");
      button.focus();
      throw new Error("请先点击完成人机验证。");
    }
  };
}
