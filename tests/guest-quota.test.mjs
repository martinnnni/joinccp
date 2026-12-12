import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../worker.js";
import { withGuestQuota, GUEST_QUESTION_LIMIT } from "../mentor-guest.js";
import { mentorErrorPayload, mentorErrorText } from "../mentor-errors.js";

const device = "a".repeat(32);
const key = "mentor-lifetime:" + device;
function request(path = "/api/mentor/chat", cookie = device, question = "现在是什么时间？") {
  return new Request("https://example.test" + path, { method: "POST", headers: {
    origin: "https://example.test", "content-type": "application/json", "cf-connecting-ip": "1.2.3.4",
    ...(cookie ? { cookie: "device=" + cookie } : {})
  }, body: JSON.stringify({ question }) });
}
function fixture(t) {
  const database = new DatabaseSync(":memory:");
  t.after(() => database.close());
  database.exec("CREATE TABLE guest_usage(device_key TEXT PRIMARY KEY,day TEXT NOT NULL,count INTEGER NOT NULL DEFAULT 0); CREATE TABLE mentor_question_logs(user_id INTEGER,question TEXT,intent TEXT,top_similarity REAL,outcome TEXT)");
  const DB = { prepare(sql) { const statement = database.prepare(sql); let args = []; return {
    bind(...values) { args = values; return this; },
    async first() { return statement.get(...args) ?? null; },
    async run() { return { meta: { changes: Number(statement.run(...args).changes) } }; }
  }; } };
  return { DB, database };
}
const success = () => Promise.resolve(Response.json({ ok: true, answer: "公开回答" }));

test("一个 Cookie 前十次成功，第十一次被阻止；不按天清零", async t => {
  const env = fixture(t);
  for (let i = 0; i < GUEST_QUESTION_LIMIT; i++) assert.equal((await withGuestQuota(request(), env, success)).status, 200);
  env.database.prepare("UPDATE guest_usage SET day='2000-01-01'").run();
  const result = await withGuestQuota(request(), env, () => { throw Error("不得调用模型"); });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { ok: true, answer: "未登录仅限十次对话，请登录后继续使用。", sources: [], route: "guest_limit", limitExceeded: true });
  assert.equal(env.database.prepare("SELECT count FROM guest_usage WHERE device_key=?").get(key).count,10);
});
test("并发请求原子占用额度，不会突破十次", async t => {
  const env = fixture(t);
  const results = await Promise.all(Array.from({ length: 30 }, () => withGuestQuota(request(), env, success)));
  const replies = await Promise.all(results.map(response => response.json()));
  assert.equal(replies.filter(x => !x.limitExceeded).length, 10);
  assert.equal(replies.filter(x => x.route === "guest_limit").length, 20);
  assert.equal(env.database.prepare("SELECT count FROM guest_usage WHERE device_key=?").get(key).count, 10);
});
test("同 IP 的不同 Cookie 额度独立，缺失 Cookie 先建立标识而不调用模型", async t => {
  const env = fixture(t);
  for (let i=0; i<10; i++) await withGuestQuota(request(),env,success);
  assert.equal((await withGuestQuota(request(undefined,"b".repeat(32)),env,success)).status,200);
  const handshake = await withGuestQuota(request(undefined,""),env,()=>{throw Error("不得调用模型");});
  assert.equal((await handshake.json()).code,"M-111");
  assert.match(handshake.headers.get("set-cookie"),/^device=[a-f0-9]{32}; HttpOnly; Secure;/);
});
test("模型失败和非法问题不扣成功次数", async t => {
  const env = fixture(t);
  await assert.rejects(withGuestQuota(request(),env,async()=>{throw Error("private diagnostic");}));
  assert.equal(env.database.prepare("SELECT count FROM guest_usage WHERE device_key=?").get(key).count,0);
  await withGuestQuota(request(),env,async()=>Response.json({ok:false},{status:503}));
  assert.equal(env.database.prepare("SELECT count FROM guest_usage WHERE device_key=?").get(key).count,0);
  const invalid = await worker.fetch(request(undefined,device,""),env);
  assert.equal(invalid.status,400);
  assert.equal((await invalid.json()).error,"错误代码 M-107。请将错误代码报告给辅导员和支持团队");
  assert.equal(env.database.prepare("SELECT count FROM guest_usage WHERE device_key=?").get(key).count,0);
});
test("真实访客路由可问公开时间，但不能调用学生/办公任务或读个人档案", async t => {
  const env = fixture(t);
  const response = await worker.fetch(request(),env);
  assert.equal(response.status,200);
  assert.equal((await response.json()).route,"current_time");
  const personal = await worker.fetch(request(undefined,device,"我的培养阶段是什么？"),env);
  assert.equal((await personal.json()).requiresLogin,true);
  for (const path of ["/api/agent/plan","/api/office/plan","/api/mentor/review"]) {
    const denied = await worker.fetch(request(path),env);
    assert.equal(denied.status,401);
    assert.deepEqual(await denied.json(),{ok:false,error:"错误代码 M-109。请将错误代码报告给辅导员和支持团队",code:"M-109"});
  }
});
test("未登录访客限额内调用 DeepSeek；超出 IP 日限额不调用模型", async t => {
  const env = { ...fixture(t), DEEPSEEK_API_KEY: "test-key", GUEST_IP_DAILY_LIMIT: "12" };
  let externalCalls = 0;
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://api.deepseek.com/chat/completions");
    assert.equal(options.headers.authorization, "Bearer test-key");
    externalCalls++;
    const payload = JSON.parse(options.body);
    return Response.json({ choices: [{ message: { content: payload.response_format
      ? JSON.stringify({ intent: "business", reason: "材料写作" }) : "可以先梳理入党动机，再结合自身学习生活展开。" } }] });
  };
  t.after(() => { globalThis.fetch = previous; });
  const response = await worker.fetch(request(undefined, device, "入党申请书怎么写？"), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.ok(["business", "advisory"].includes(body.route));
  assert.match(body.answer, /先梳理入党动机/);
  assert.equal(externalCalls, 2);
  assert.equal(env.database.prepare("SELECT count FROM guest_usage WHERE device_key=?").get(key).count, 1);
  // 同 IP 切换不同 Cookie，达到 IP 日上限后被拦截。
  for (let i = 0; i < 11; i++) {
    const r = await withGuestQuota(request(undefined, i.toString(16).padStart(32, "c")), env, success);
    assert.equal((await r.json()).limitExceeded, undefined);
  }
  const blocked = await worker.fetch(request(undefined, "f".repeat(32), "入党申请书怎么写？"), env);
  assert.equal((await blocked.json()).limitExceeded, true);
  assert.equal(externalCalls, 2);
});
test("两类助手及未知异常共用代码格式，不拼接异常详情", () => {
  assert.equal(mentorErrorText({code:"M-102",message:"余额不足 secret"}),"错误代码 M-102。请将错误代码报告给辅导员和支持团队");
  assert.equal(mentorErrorText(new Error("upstream private error")),"错误代码 M-105。请将错误代码报告给辅导员和支持团队");
  assert.deepEqual(mentorErrorPayload({status:403,message:"仅限管理员"}),{ok:false,error:"错误代码 M-108。请将错误代码报告给辅导员和支持团队",code:"M-108"});
  assert.equal(mentorErrorText("M-110"),"未登录仅限十次对话，请登录后继续使用。");
});
