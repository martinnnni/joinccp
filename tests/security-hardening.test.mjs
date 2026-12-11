import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import JSZip from "jszip";
import worker from "../worker.js";
import { applyMigrations } from "../server/runtime.mjs";
import { requestClass } from "../server/security.mjs";
import { matchesUploadType, uploadType } from "../upload-types.js";
import { redactSensitivePii } from "../mentor-review.js";

const pepper = "s".repeat(40);
const hash = v => createHash("sha256").update(v).digest("hex");
const hmacHex = (s, v) => createHmac("sha256", s).update(v).digest("hex");

function setup(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  applyMigrations(db);
  db.exec(`
    INSERT INTO departments(id,name) VALUES (1,'理学院'),(2,'航空学院');
    INSERT INTO grades(id,college_id,name) VALUES (1,1,'23级'),(2,1,'24级');
    INSERT INTO majors(id,college_id,grade_id,name) VALUES (1,1,1,'信息与计算科学'),(2,1,1,'数学'),(3,1,2,'物理学');
    INSERT INTO classes(id,major_id,name) VALUES (1,1,'信计2301'),(2,1,'信计2302'),(3,2,'数学2301'),(4,3,'物理2401');
  `);
  const insertUser = (id, username, role, departmentId, gradeId, classId, name) => {
    const salt = "a".repeat(32);
    const verifier = hmacHex(pepper, username.toLowerCase() + ":" + "b".repeat(64));
    db.prepare("INSERT INTO users(id,username,password_salt,password_verifier,role,department_id,grade_id,class_id,name) VALUES(?,?,?,?,?,?,?,?,?)")
      .run(id, username, salt, verifier, role, departmentId, gradeId, classId, name);
  };
  insertUser(1, "admin", "admin", null, null, null, "总管理员");
  insertUser(2, "counselor23", "counselor", 1, 1, null, "23级辅导员");
  insertUser(3, "counselor24", "counselor", 1, 2, null, "24级辅导员");
  insertUser(10, "230101", "student", 1, null, 1, "张三");
  insertUser(11, "230102", "student", 1, null, 2, "李四");
  insertUser(12, "230201", "student", 1, null, 3, "王五");
  insertUser(13, "240101", "student", 1, null, 4, "赵六");
  db.exec(`
    INSERT INTO profiles(user_id,name,student_no) VALUES
      (10,'张三','230101'),(11,'李四','230102'),(12,'王五','230201'),(13,'赵六','240101');
  `);

  const tokens = {};
  for (const uid of [1, 2, 3, 10, 11, 12, 13]) {
    const tok = uid.toString(16).padStart(64, "e");
    db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,'2099-01-01T00:00:00Z')").run(hash(tok), uid);
    tokens[uid] = "session=" + tok;
  }

  const files = new Map();
  const DB = {
    prepare(sql) {
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async first() { return db.prepare(sql).get(...args) ?? null; },
        async all() { return { results: db.prepare(sql).all(...args) }; },
        async run() {
          const r = db.prepare(sql).run(...args);
          return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid || 0) } };
        }
      };
    },
    async batch(statements) {
      const out = [];
      for (const s of statements) out.push(await s.run());
      return out;
    }
  };
  const FILES = {
    async put(key, val) { files.set(key, val); },
    async get(key) { return files.has(key) ? { body: files.get(key) } : null; },
    async delete(key) { files.delete(key); }
  };
  const env = { DB, FILES, AUTH_PEPPER: pepper, DEEPSEEK_API_KEY: "test-key" };

  const call = async (path, { method = "GET", cookie, body, headers = {} } = {}) => {
    const jobs = [];
    const reqHeaders = { ...headers };
    if (cookie) reqHeaders.cookie = cookie;
    if (method !== "GET" && method !== "HEAD") {
      reqHeaders.origin = "https://cauc.pw";
      if (body && !(body instanceof FormData)) reqHeaders["content-type"] = "application/json";
    }
    const req = new Request("https://cauc.pw" + path, {
      method, headers: reqHeaders,
      ...(body ? { body: body instanceof FormData ? body : JSON.stringify(body) } : {})
    });
    const res = await worker.fetch(req, env, { waitUntil: job => jobs.push(job) });
    await Promise.all(jobs);
    return res;
  };
  return { db, env, tokens, files, call };
}

test("P1-1: 分层截止时间按 班级 > 专业 > 年级 > 全校 生效，且辅导员严格隔离在管辖年级内", async t => {
  const { db, tokens, call } = setup(t);
  const materialId = db.prepare("SELECT id FROM materials WHERE stage_slug='application' ORDER BY id LIMIT 1").get().id;

  // 管理员可设全校截止时间
  let res = await call("/api/admin/materials/deadline", {
    method: "POST", cookie: tokens[1],
    body: { materialId, deadline: "2026-12-30 23:59", scopeType: "all", scopeId: 0 }
  });
  assert.equal(res.status, 200);

  // 23级辅导员不可设全校截止时间，也不可设24级/24级专业/24级班级
  for (const forbidden of [
    { scopeType: "all", scopeId: 0 },
    { scopeType: "grade", scopeId: 2 },
    { scopeType: "major", scopeId: 3 },
    { scopeType: "class", scopeId: 4 }
  ]) {
    res = await call("/api/admin/materials/deadline", {
      method: "POST", cookie: tokens[2],
      body: { materialId, deadline: "2026-12-25 18:00", ...forbidden }
    });
    assert.equal(res.status, 403, JSON.stringify(forbidden));
  }

  // 23级辅导员分别设置：23级全年级 -> 信计专业 -> 信计2301班
  assert.equal((await call("/api/admin/materials/deadline", {
    method: "POST", cookie: tokens[2],
    body: { materialId, deadline: "2026-12-28 20:00", scopeType: "grade", scopeId: 1 }
  })).status, 200);
  assert.equal((await call("/api/admin/materials/deadline", {
    method: "POST", cookie: tokens[2],
    body: { materialId, deadline: "2026-12-26 20:00", scopeType: "major", scopeId: 1 }
  })).status, 200);
  assert.equal((await call("/api/admin/materials/deadline", {
    method: "POST", cookie: tokens[2],
    body: { materialId, deadline: "2026-12-24 18:00", scopeType: "class", scopeId: 1 }
  })).status, 200);

  const studentDeadline = async uid => {
    const profile = await (await call("/api/profile", { cookie: tokens[uid] })).json();
    return profile.materials.find(m => m.id === materialId).deadline;
  };
  assert.equal(await studentDeadline(10), "2026-12-24 18:00"); // 信计2301 -> 班级优先
  assert.equal(await studentDeadline(11), "2026-12-26 20:00"); // 信计2302 -> 专业优先
  assert.equal(await studentDeadline(12), "2026-12-28 20:00"); // 数学2301 -> 年级优先
  assert.equal(await studentDeadline(13), "2026-12-30 23:59"); // 物理2401 -> 全校兜底
});

test("P0-2: 审计日志记录登录失败、改密、文件下载与管理写操作，且拒绝 X-Forwarded-For 伪造 IP", async t => {
  const { db, tokens, call } = setup(t);

  // 登录失败留痕且只认 CF-Connecting-IP，忽略客户端伪造的 X-Forwarded-For
  const badLogin = await call("/api/login", {
    method: "POST",
    headers: { "cf-connecting-ip": "114.114.114.114", "x-forwarded-for": "1.1.1.1" },
    body: { username: "admin", verifier: "0".repeat(64) }
  });
  assert.equal(badLogin.status, 401);
  const failedLog = db.prepare("SELECT * FROM operation_logs WHERE action='login_failed' ORDER BY id DESC LIMIT 1").get();
  assert.equal(failedLog.targets, "admin");
  assert.equal(failedLog.ip, "114.114.114.114");

  // 改密留痕 + 吊销旧会话并签发新 Cookie（P2-2）
  const oldCookie = tokens[10];
  const change = await call("/api/change-password", {
    method: "POST", cookie: oldCookie,
    headers: { "cf-connecting-ip": "223.5.5.5", "x-forwarded-for": "9.9.9.9" },
    body: { oldVerifier: "b".repeat(64), newSalt: "c".repeat(32), newVerifier: "d".repeat(64) }
  });
  assert.equal(change.status, 200);
  const newCookie = change.headers.get("set-cookie")?.split(";")[0];
  assert.ok(newCookie && newCookie !== oldCookie, "改密后必须轮换新会话 Token");
  assert.equal((await call("/api/me", { cookie: oldCookie })).status, 401, "旧会话必须立即失效");
  assert.equal((await call("/api/me", { cookie: newCookie })).status, 200, "新会话可用");
  const pwLog = db.prepare("SELECT * FROM operation_logs WHERE action='change_password' ORDER BY id DESC LIMIT 1").get();
  assert.equal(pwLog.ip, "223.5.5.5");

  // 学生只能通过 /api/my/operation-logs 查看脱敏自身记录，访问 /api/admin/operation-logs 被拒
  assert.equal((await call("/api/admin/operation-logs", { cookie: newCookie })).status, 403);
  const myLogs = await (await call("/api/my/operation-logs", { cookie: newCookie })).json();
  assert.ok(myLogs.logs.some(row => row.action === "change_password"));
  assert.equal("ip" in myLogs.logs[0], false);
  assert.equal("policy_reason" in myLogs.logs[0], false);
});

test("P2-1 & P2-2: 未登录 /api/config 不暴露院系与班长 ID；工作人员会话有效期收紧为 24 小时", async t => {
  const { tokens, call } = setup(t);
  const anon = await (await call("/api/config")).json();
  assert.deepEqual(anon.colleges, []);
  assert.deepEqual(anon.grades, []);
  assert.deepEqual(anon.majors, []);
  assert.deepEqual(anon.classes, []);

  const authed = await (await call("/api/config", { cookie: tokens[1] })).json();
  assert.ok(authed.classes.length >= 4);

  const staffLogin = await call("/api/login", {
    method: "POST", body: { username: "admin", verifier: "b".repeat(64) }
  });
  assert.equal(staffLogin.status, 200);
  assert.match(staffLogin.headers.get("set-cookie"), /Max-Age=86400/);
});

test("P0-3: OFFICE_AGENT_ENABLED=false 熔断办公助理", async t => {
  const { env, tokens, call } = setup(t);
  env.OFFICE_AGENT_ENABLED = "false";
  const res = await call("/api/office/plan", { method: "POST", cookie: tokens[1], body: { question: "查学生名单" } });
  assert.equal(res.status, 403);
});

test("P1-3 & P1-4 & P2-3: PII 脱敏、OOXML 宏拦截与网关限流分类顺序", async () => {
  const masked = redactSensitivePii("身份证 11010120000101123X，手机 13812345678，邮箱 test@cauc.edu.cn");
  assert.doesNotMatch(masked, /11010120000101123X|13812345678|test@cauc\.edu\.cn/);
  assert.match(masked, /\[身份证号已脱敏\].*\[手机号已脱敏\].*\[邮箱已脱敏\]/);

  // 正常 DOCX 通过
  const okZip = new JSZip();
  okZip.file("[Content_Types].xml", "<Types/>");
  okZip.file("word/document.xml", "<w:document/>");
  assert.equal(await matchesUploadType(new File([await okZip.generateAsync({ type: "uint8array" })], "ok.docx"), uploadType("ok.docx")), true);

  // 普通 ZIP 改后缀伪装 DOCX 拒绝
  const fakeZip = new JSZip();
  fakeZip.file("readme.txt", "hello");
  assert.equal(await matchesUploadType(new File([await fakeZip.generateAsync({ type: "uint8array" })], "fake.docx"), uploadType("fake.docx")), false);

  // 含 VBA 宏的 DOCX 拒绝
  const macroZip = new JSZip();
  macroZip.file("[Content_Types].xml", "<Types/>");
  macroZip.file("word/document.xml", "<w:document/>");
  macroZip.file("word/vbaProject.bin", "macro payload");
  assert.equal(await matchesUploadType(new File([await macroZip.generateAsync({ type: "uint8array" })], "macro.docx"), uploadType("macro.docx")), false);

  // 限流分类优先级正确
  assert.equal(requestClass("/api/office/execute", "POST"), "upload");
  assert.equal(requestClass("/api/agent/upload", "POST"), "upload");
  assert.equal(requestClass("/api/change-password", "POST"), "auth");
  assert.equal(requestClass("/api/admin/watermark/lookup", "POST"), "auth");
});
