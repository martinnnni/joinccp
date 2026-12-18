import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import worker, { checkRoutes, officeRoutes } from "../worker.js";

const counselor = { id: 8, role: "counselor", grade_id: 2 };
const admin = { id: 1, role: "admin" };
const migrations = new URL("../migrations/", import.meta.url);

function setup(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of readdirSync(migrations).filter(file => file.endsWith(".sql")).sort()) {
    db.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  const deleted = [];
  const env = {
    DEEPSEEK_API_KEY: "test", AUTH_PEPPER: "x".repeat(40),
    DB: {
      prepare(sql) {
        const statement = db.prepare(sql);
        let params = [];
        return {
          bind(...values) { params = values; return this; },
          async first() { return statement.get(...params); },
          async all() { return { results: statement.all(...params) }; },
          async run() {
            const result = statement.run(...params);
            return { meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
          }
        };
      },
      async batch(statements) {
        db.exec("BEGIN");
        try {
          const results = [];
          for (const statement of statements) results.push(await statement.run());
          db.exec("COMMIT");
          return results;
        } catch (error) { db.exec("ROLLBACK"); throw error; }
      }
    },
    FILES: { async put() {}, async delete(key) { deleted.push(key); } }
  };
  db.exec(`
    INSERT INTO departments(id,name) VALUES(2,'甲院'),(3,'乙院');
    INSERT INTO grades(id,college_id,name) VALUES(2,2,'甲年级'),(3,3,'乙年级');
    INSERT INTO majors(id,college_id,grade_id,name) VALUES(2,2,2,'甲专业'),(3,3,3,'乙专业');
    INSERT INTO classes(id,major_id,name) VALUES(2,2,'甲一班'),(3,3,'乙一班');
    INSERT INTO users(id,username,password_salt,password_verifier,role,department_id,major_id,class_id,grade_id) VALUES
      (1,'admin-test','','','admin',NULL,NULL,NULL,NULL),(8,'staff-test','','','counselor',2,NULL,NULL,2),
      (11,'100011','','','student',2,NULL,2,NULL),(12,'100012','','','student',2,NULL,2,NULL),(13,'100013','','','student',3,NULL,3,NULL);
    INSERT INTO profiles(user_id,name,student_no,grade) VALUES
      (11,'测试甲','100011','2026'),(12,'测试乙','100012','2026'),(13,'测试丙','100013','2026');
  `);
  const call = (kind, payload, user = counselor) => {
    const path = "/api/office/" + kind;
    return officeRoutes(new Request("https://example.test" + path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
    }), env, path, user);
  };
  let desired;
  t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [{
    message: { content: JSON.stringify({ reply: "请核对", action: desired }) }
  }] }));
  return {
    db, deleted, env, call,
    async plan(action, user = counselor) {
      desired = action;
      return (await call("plan", { question: "处理测试任务" }, user)).json();
    },
    execute: (plan, user) => call("execute", { planId: plan.id, jitToken: plan.jitToken }, user)
  };
}

test("卡片先出现，补全内容后获得执行授权，缺失范围不默认全体", async t => {
  const {db,call}=setup(t);
  const result=await (await call("plan",{editable:true,question:"给甲一班发通知"})).json();
  assert.equal(result.draft.type,"send_notifications");assert.deepEqual(result.draft.audience,{classId:2});
  assert.equal(result.plan,null);
  assert.equal(result.catalog.students.length,2);assert.ok(!result.catalog.grades.some(g=>g.id===3));
  assert.equal(db.prepare("SELECT count(*) AS n FROM office_plans").get().n,0);
  const incomplete=await (await call("prepare",{action:result.draft})).json();
  assert.ok(incomplete.validationErrors);assert.equal(incomplete.plan,null);
  const missingScope=await (await call("prepare",{action:{type:"delete_students"}})).json();
  assert.match(missingScope.validationErrors[0],/范围/);
  const disguisedScope=await (await call("prepare",{action:{type:"delete_students",rows:[{}]}})).json();
  assert.match(disguisedScope.validationErrors[0],/范围/);
  const prepared=await (await call("prepare",{action:{...result.draft,title:"材料提醒",content:"请检查材料"}})).json();
  assert.match(prepared.plan.preview,/测试甲.*测试乙/);
  assert.doesNotMatch(prepared.plan.preview,/测试丙/);
  assert.equal((await (await call("execute",{planId:prepared.plan.id,jitToken:prepared.plan.jitToken})).json()).count,2);
  await assert.rejects(call("execute",{planId:prepared.plan.id,jitToken:prepared.plan.jitToken}),{status:409});
});
test("不删了直接取消当前用户待确认计划，不调用模型且不能再次执行",async t=>{
  const {db,call,plan,execute,env}=setup(t);
  const completed=(await plan({type:"send_notifications",students:[{student:"100011"}],title:"已完成",content:"已发送"})).plan;
  await execute(completed);
  const pending=(await plan({type:"delete_students",students:[{student:"100011"}]})).plan;
  const other=(await plan({type:"delete_students",students:[{student:"100012"}]},admin)).plan;
  const otherExpiry=db.prepare("SELECT expires_at FROM office_plans WHERE id=?").get(other.id).expires_at;
  env.DEEPSEEK_API_KEY="";
  t.mock.method(globalThis,"fetch",()=>{throw new Error("取消不能调用模型");});
  const result=await (await call("plan",{question:"不删了",editable:true,context:{action:{type:"delete_students",students:[{student:"100011"}]},status:"prepared"}})).json();
  assert.equal(result.cancelled,true);assert.equal(result.plan,null);assert.doesNotMatch(result.answer,/M-106/);
  await assert.rejects(execute(pending),e=>[403,409].includes(e.status));
  assert.equal(db.prepare("SELECT deleted_at FROM users WHERE id=11").get().deleted_at,null);
  assert.equal(db.prepare("SELECT status FROM office_plans WHERE id=?").get(completed.id).status,"done");
  assert.equal(db.prepare("SELECT expires_at FROM office_plans WHERE id=?").get(other.id).expires_at,otherExpiry);
  assert.equal((await (await execute(other,admin)).json()).count,1);
  assert.equal((await (await call("plan",{question:"算了"})).json()).cancelled,true);
});
test("取消与确认竞争时，过期校验在执行加锁时再次生效",async t=>{
  const {db,env,plan,execute}=setup(t);
  const pending=(await plan({type:"send_notifications",students:[{student:"100011"}],title:"提醒",content:"不能发出"})).plan;
  const prepare=env.DB.prepare.bind(env.DB);
  env.DB.prepare=sql=>{
    const statement=prepare(sql);
    if(sql.startsWith("UPDATE office_plans SET status='running'")) {
      const run=statement.run.bind(statement);
      statement.run=async()=>{db.prepare("UPDATE office_plans SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(pending.id);return run();};
    }
    return statement;
  };
  await assert.rejects(execute(pending),{status:409});
  assert.equal(db.prepare("SELECT count(*) AS n FROM notifications").get().n,0);
});
test("礼貌回复、口头确认、附件过多与未选操作都不跳错误码",async t=>{
  const {db,call,env}=setup(t);
  env.DEEPSEEK_API_KEY="";
  t.mock.method(globalThis,"fetch",()=>{throw new Error("这些交互不需要模型");});
  for(const question of ["好的","谢谢","收到","确认","继续","你好"]) {
    const result=await (await call("plan",{question,editable:true,context:{action:{type:"delete_students",students:[{student:"100011"}]},status:"prepared"}})).json();
    assert.equal(result.conversationOnly,true);assert.equal(result.plan,null);assert.doesNotMatch(result.answer,/错误代码/);
  }
  const missing=await (await call("prepare",{action:{type:""}})).json();
  assert.match(missing.validationErrors[0],/选择/);
  const many=await (await call("plan",{question:"上传资料",files:Array.from({length:11},(_,i)=>({name:i+".pdf"}))})).json();
  assert.match(many.answer,/10 份/);assert.equal(many.plan,null);
  assert.equal(db.prepare("SELECT count(*) AS n FROM office_plans").get().n,0);
});
test("模型偶发空回复重试一次，持续空回复仍保留真实 M-106",async t=>{
  const {call}=setup(t);let calls=0;
  t.mock.method(globalThis,"fetch",async()=>{
    calls++;return Response.json({choices:[{message:{content:calls===1?"":JSON.stringify({reply:"请核对",action:{type:"send_notifications",audience:{classId:2},title:"提醒",content:"请交材料"}})}}]});
  });
  const result=await (await call("plan",{editable:true,question:"给甲一班的同学发送一条站内通知，标题提醒，内容请交材料"})).json();
  assert.equal(calls,2);assert.equal(result.draft.type,"send_notifications");
  calls=0;
  t.mock.method(globalThis,"fetch",async()=>{calls++;return Response.json({choices:[{message:{content:""}}]});});
  await assert.rejects(call("plan",{editable:true,question:"请帮我处理一下上面提到的内容",context:{action:{type:"send_notifications",title:"提醒"},status:"editing"}}),{code:"M-106"});
  assert.equal(calls,2);
});
test("卡片准备仍拒绝越权，学生不能访问目录或准备接口",async t=>{
  const {call,env}=setup(t);
  await assert.rejects(call("prepare",{action:{type:"send_notifications",audience:{classId:3},title:"提醒",content:"测试"}}),{status:403});
  await assert.rejects(call("prepare",{action:{type:"create_department",name:"学院"}}),{status:403});
  await assert.rejects(call("prepare",{action:{type:"reset_password",student:"100011"}},{id:11,role:"student"}),{status:403});
  await assert.rejects(officeRoutes(new Request("https://example.test/api/office/catalog"),env,"/api/office/catalog",{id:11,role:"student"}),{status:403});
  const conflicting=await (await call("prepare",{action:{type:"send_notifications",audience:{classId:2,majorId:3},title:"提醒",content:"测试"}})).json();
  assert.match(conflicting.validationErrors[0],/不一致/);
});
test("普通问题走问答接口，即使模型误判也不写操作计划",async t=>{
  const {db,call,env}=setup(t);const prompts=[];
  env.USER_AI_DAILY_LIMIT="1";
  const day=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  db.prepare("INSERT INTO mentor_usage(user_id,day,request_count) VALUES(?,?,?)").run(counselor.id,day,1000);
  t.mock.method(globalThis,"fetch",async(_url,init)=>{
    const payload=JSON.parse(init.body);prompts.push(payload.messages[0].content);
    return Response.json({choices:[{message:{content:payload.response_format ? JSON.stringify({intent:"business",reason:"操作指南"}) : "请在常用工具里选择站内通知。"}}]});
  });
  const result=await (await call("plan",{editable:true,question:"怎么发送通知？"})).json();
  assert.ok(result.answer);assert.equal(result.draft,undefined);
  assert.ok(!prompts.some(p=>p.includes("你是中国民航大学理学院党员发展辅助系统的办公助理")));
  assert.equal(db.prepare("SELECT count(*) AS n FROM office_plans").get().n,0);
});
test("普通问答也保留较早上下文和卡片参考，不误变成写操作",async t=>{
  const {call}=setup(t);let finalMessages;
  t.mock.method(globalThis,"fetch",async(_url,init)=>{
    const payload=JSON.parse(init.body);
    if(!payload.response_format)finalMessages=payload.messages;
    return Response.json({choices:[{message:{content:payload.response_format?JSON.stringify({intent:"business",reason:"系统使用"}):"可以先检查通知范围。"}}]});
  });
  const history=[{role:"user",content:"早先约定的主题是年级材料提醒"},...Array.from({length:10},(_,i)=>({role:i%2?"assistant":"user",content:"交流步骤 "+i}))];
  const result=await (await call("plan",{editable:true,question:"怎么使用站内通知？",history,context:{action:{type:"send_notifications",title:"本周材料提醒",audience:{classId:2}},status:"editing"}})).json();
  assert.ok(result.answer);assert.equal(result.draft,undefined);
  assert.ok(finalMessages.some(m=>m.content.includes("早先约定的主题")));
  assert.ok(finalMessages.some(m=>m.content.includes("本周材料提醒")));
});
test("范围修改与批量重置使用真实学生快照，取消管理员和清除期限必须明确",async t=>{
  const {db,call}=setup(t);
  const update=await (await call("prepare",{action:{type:"update_students",audience:{classId:2},changes:{grade:"2027"}}})).json();
  assert.match(update.plan.preview,/测试甲.*2027/);
  await call("execute",{planId:update.plan.id,jitToken:update.plan.jitToken});
  assert.equal(db.prepare("SELECT grade FROM profiles WHERE user_id=11").get().grade,"2027");
  const reset=await (await call("prepare",{action:{type:"reset_passwords",audience:{classId:2}}})).json();
  assert.deepEqual(reset.plan.targets.map(t=>t.studentNo),["100011","100012"]);
  const credentials=reset.plan.targets.map(t=>({studentNo:t.studentNo,newSalt:"a".repeat(32),newVerifier:"b".repeat(64)}));
  await call("execute",{planId:reset.plan.id,jitToken:reset.plan.jitToken,credentials});
  assert.equal(db.prepare("SELECT must_change_password FROM users WHERE id=11").get().must_change_password,1);
  assert.equal(db.prepare("SELECT must_change_password FROM users WHERE id=13").get().must_change_password,0);
  db.exec("UPDATE classes SET monitor_user_id=11 WHERE id=2");
  const monitor=await (await call("prepare",{action:{type:"set_monitor",classId:2,remove:true}})).json();
  await call("execute",{planId:monitor.plan.id,jitToken:monitor.plan.jitToken});
  assert.equal(db.prepare("SELECT monitor_user_id FROM classes WHERE id=2").get().monitor_user_id,null);
  const deadline=await (await call("prepare",{action:{type:"set_deadline",materialId:1,all:true,deadline:""}})).json();
  assert.match(deadline.validationErrors[0],/清除/);
});
test("模型异常时明确操作仍有可编辑卡片，草稿保留异构更新",async t=>{
  const {call}=setup(t);
  t.mock.method(globalThis,"fetch",async()=>Response.json({choices:[{message:{content:"broken-json"}}]}));
  const result=await (await call("plan",{editable:true,question:"帮我给甲一班所有学生发送一条站内通知，内容我在卡片里面补充"})).json();
  assert.equal(result.draft.type,"send_notifications");assert.deepEqual(result.draft.audience,{classId:2});
});
test("卡片可按班级审阅最新待审材料，且不会触碰其他年级",async t=>{
  const {db,call}=setup(t);
  db.exec("INSERT INTO checks(student_id,material_id,r2_key,filename) SELECT u.id,m.id,'checks/test/'||u.id,u.id||'.docx' FROM users u CROSS JOIN materials m WHERE u.id IN (11,12,13) AND m.id=(SELECT MIN(id) FROM materials)");
  const result=await (await call("prepare",{action:{type:"review_materials",audience:{classId:2},status:"已通过"}})).json();
  assert.match(result.plan.preview,/测试甲/);assert.doesNotMatch(result.plan.preview,/测试丙/);
  await call("execute",{planId:result.plan.id,jitToken:result.plan.jitToken});
  assert.equal(db.prepare("SELECT review_status FROM checks WHERE student_id=11").get().review_status,"已通过");
  assert.equal(db.prepare("SELECT review_status FROM checks WHERE student_id=13").get().review_status,"待审阅");
});
test("短追问进入上下文模型，保留卡片编辑内容且仍只生成草稿",async t=>{
  const {db,call}=setup(t);let payload;
  t.mock.method(globalThis,"fetch",async(_url,init)=>{
    payload=JSON.parse(init.body);
    return Response.json({choices:[{message:{content:JSON.stringify({reply:"范围已调整",action:{type:"send_notifications",audience:{classId:2}}})}}]});
  });
  const result=await (await call("plan",{editable:true,question:"改成甲一班",context:{action:{type:"send_notifications",audience:{all:true},title:"提醒",content:"老师编辑过的正文"},status:"prepared"},history:[{role:"user",content:"发送站内通知"}]})).json();
  assert.equal(result.draft.type,"send_notifications");assert.equal(result.draft.content,"老师编辑过的正文");
  assert.deepEqual(result.draft.audience,{classId:2});assert.equal(result.plan,null);
  assert.ok(payload.messages.some(m=>m.content.includes("老师编辑过的正文")));
  assert.equal(db.prepare("SELECT count(*) AS n FROM notifications").get().n,0);
});

test("站内信预览确定收件人，确认只发送一次，执行前复核院系", async t => {
  const { db, plan, execute } = setup(t);
  const action = { type: "send_notifications", audience: { grade: "2026" }, title: "材料提醒", content: "请核对材料。\n具体日期另行通知。" };
  const first = (await plan(action)).plan;
  assert.match(first.preview, /测试甲.*测试乙/);
  assert.doesNotMatch(first.preview, /测试丙/);
  assert.ok(first.preview.includes(action.content));
  assert.equal(db.prepare("SELECT count(*) AS n FROM notifications").get().n, 0);
  await assert.rejects(execute(first, admin), { status: 409 });
  db.exec("UPDATE users SET class_id=3 WHERE id=12");
  await assert.rejects(execute(first), { status: 409 });
  assert.equal(db.prepare("SELECT count(*) AS n FROM notifications").get().n, 0);
  db.exec("UPDATE users SET class_id=2 WHERE id=12; UPDATE users SET class_id=2 WHERE id=13");
  assert.equal((await (await execute(first)).json()).count, 2);
  await assert.rejects(execute(first), { status: 409 });
  assert.deepEqual(db.prepare("SELECT student_id FROM notifications ORDER BY id").all().map(row => row.student_id), [11, 12]);
});

test("办公 JIT 授权绑定操作者、操作内容和到期计划", async t => {
  const { db, plan, call } = setup(t);
  const grant = (await plan({ type: "send_notifications", students: [{ student: "100011" }], title: "提醒", content: "请查看材料。" })).plan;
  assert.match(grant.jitToken, /^[a-f0-9]{64}$/);
  await assert.rejects(call("execute", { planId: grant.id }), { status: 403 });
  await assert.rejects(call("execute", { planId: grant.id, jitToken: "0".repeat(64) }), { status: 403 });
  const original = db.prepare("SELECT payload_json FROM office_plans WHERE id=?").get(grant.id).payload_json;
  db.prepare("UPDATE office_plans SET payload_json=? WHERE id=?").run(JSON.stringify({ ...JSON.parse(original), content: "已被改写" }), grant.id);
  await assert.rejects(call("execute", { planId: grant.id, jitToken: grant.jitToken }), { status: 403 });
  assert.equal(db.prepare("SELECT count(*) AS n FROM notifications").get().n, 0);
  db.prepare("UPDATE office_plans SET payload_json=? WHERE id=?").run(original, grant.id);
  assert.equal((await (await call("execute", { planId: grant.id, jitToken: grant.jitToken })).json()).count, 1);
  await assert.rejects(call("execute", { planId: grant.id, jitToken: grant.jitToken }), { status: 409 });
});

test("回收站保留材料，跨院系名单整批拒绝", async t => {
  const { db, deleted, plan, execute } = setup(t);
  db.exec("INSERT INTO checks(student_id,material_id,r2_key,filename) SELECT 11,id,'checks/test/a.docx','a.docx' FROM materials LIMIT 1");
  const rejected = await plan({ type: "delete_students", students: [{ student: "100011" }, { student: "100013" }] });
  assert.equal(rejected.plan, null);
  assert.equal(db.prepare("SELECT count(*) AS n FROM office_plans").get().n, 0);
  const accepted = (await plan({ type: "delete_students", students: [{ student: "测试甲" }, { student: "100012" }] })).plan;
  assert.match(accepted.preview, /回收站/);
  assert.match(accepted.preview, /100011.*100012/);
  assert.equal(db.prepare("SELECT count(*) AS n FROM profiles").get().n, 3);
  assert.equal((await (await execute(accepted)).json()).count, 2);
  assert.equal(db.prepare("SELECT count(*) AS n FROM profiles").get().n, 3);
  assert.equal(db.prepare("SELECT count(*) AS n FROM checks").get().n, 1);
  assert.deepEqual(db.prepare("SELECT username FROM users WHERE deleted_at IS NOT NULL ORDER BY id").all().map(row => row.username), ["100011", "100012"]);
  assert.equal(db.prepare("SELECT targets FROM operation_logs WHERE action='archive_student'").get().targets, "11,12");
  assert.deepEqual(deleted, []);
});

test("管理员新增学院和生成邀请码，辅导员仅能查询本专业学生", async t => {
  const { db, plan, execute } = setup(t);
  const listing = await plan({ type: "list_students" });
  assert.match(listing.answer, /测试甲.*申请入党/);
  assert.doesNotMatch(listing.answer, /测试丙/);
  assert.equal(listing.plan, null);
  assert.equal((await plan({ type: "create_department", name: "新学院" })).plan, null);
  const college = (await plan({ type: "create_department", name: "新学院" }, admin)).plan;
  await execute(college, admin);
  const { id: collegeId } = db.prepare("SELECT id FROM departments WHERE name='新学院'").get();
  const grade = (await plan({ type: "create_grade", collegeId, name: "新年级" }, admin)).plan;
  await execute(grade, admin);
  const { id: gradeId } = db.prepare("SELECT id FROM grades WHERE name='新年级'").get();
  const major = (await plan({ type: "create_major", gradeId, name: "新专业" }, admin)).plan;
  await execute(major, admin);
  const { id: majorId } = db.prepare("SELECT id FROM majors WHERE name='新专业'").get();
  const invites = (await plan({ type: "create_invites", gradeId, count: 2 }, admin)).plan;
  const output = await (await execute(invites, admin)).json();
  assert.equal(output.count, 2);
  assert.equal(db.prepare("SELECT count(*) AS n FROM invites WHERE grade_id=? AND role='counselor'").get(gradeId).n, 2);
});

test("对话确认后推进培养阶段、审阅最新材料并通知学生", async t => {
  const { db, plan, execute } = setup(t);
  const next = (await plan({ type: "advance_students", students: [{ student: "100011" }] })).plan;
  assert.match(next.preview, /申请入党 → 积极分子/);
  await execute(next);
  assert.equal(db.prepare("SELECT current_stage_slug FROM profiles WHERE user_id=11").get().current_stage_slug, "activist");
  const material = db.prepare("SELECT id,name FROM materials LIMIT 1").get();
  db.prepare("INSERT INTO checks(student_id,material_id,r2_key,filename,monitor_approved) VALUES(11,?,'checks/old.docx','旧版.docx',1)").run(material.id);
  const reviewAction = { type: "review_materials", rows: [{ student: "100011", materialName: material.name }], status: "已通过" };
  const first = (await plan(reviewAction)).plan;
  db.prepare("INSERT INTO checks(student_id,material_id,r2_key,filename,monitor_approved) VALUES(11,?,'checks/new.docx','新版.docx',1)").run(material.id);
  await assert.rejects(execute(first), { status: 409 });
  const pending = await plan({ type: "list_submissions", pendingOnly: true });
  assert.match(pending.answer, /新版\.docx/);
  assert.doesNotMatch(pending.answer, /旧版\.docx/);
  const latest = (await plan(reviewAction)).plan;
  assert.match(latest.preview, /新版\.docx/);
  await execute(latest);
  assert.equal(db.prepare("SELECT review_status FROM checks ORDER BY id DESC LIMIT 1").get().review_status, "已通过");
  assert.equal(db.prepare("SELECT count(*) AS n FROM notifications WHERE student_id=11").get().n, 2);
});

test("批量名单逐行标记重复、缺项和已存在账号，校验通过后才创建执行计划", async t => {
  const { db, call } = setup(t);
  const bad = await (await call("roster-preview", { classId: 2, rows: [
    { name: "测试甲", studentNo: "100011", line: 4 },
    { name: "", studentNo: "100011" },
    { name: "测试丁", studentNo: "abc" }
  ] })).json();
  assert.equal(bad.plan, null);
  assert.equal(bad.roster.rows[0].line, 4);
  assert.equal(bad.roster.rows[0].issues.length, 2);
  assert.equal(bad.roster.rows[1].issues.length, 3);
  assert.equal(bad.roster.rows[2].issues.length, 1);
  const rows = [{ name: "测试丁", studentNo: "100015" }];
  assert.equal((await (await call("roster-preview", { classId: 3, rows })).json()).plan, null);
  const accepted = await (await call("roster-preview", { classId: 2, rows })).json();
  assert.equal(accepted.plan.type, "register_students");
  assert.equal(db.prepare("SELECT count(*) AS n FROM profiles WHERE student_no='100015'").get().n, 0);
  assert.equal((await (await call("execute", { planId: accepted.plan.id, jitToken: accepted.plan.jitToken })).json()).count, 1);
  assert.equal(db.prepare("SELECT must_change_password FROM users WHERE username='100015'").get().must_change_password, 1);
});

test("材料断线重试只写入一次，并保留上一版本", async t => {
  const { db, env, deleted } = setup(t);
  const path = "/api/checks";
  const user = { id: 11, role: "student", class_id: 2 };
  const material = db.prepare("SELECT id FROM materials LIMIT 1").get().id;
  const send = uploadId => {
    const form = new FormData();
    form.set("uploadId", uploadId);
    form.set("materialId", material);
    form.set("file", new File(["%PDF-1.7"], "scan.pdf", { type: "application/pdf" }));
    return checkRoutes(new Request("https://example.test" + path, { method: "POST", body: form }), env, path, user);
  };
  const first = await (await send("a".repeat(32))).json();
  const duplicate = await (await send("a".repeat(32))).json();
  assert.deepEqual(duplicate, { ok: true, id: first.id, repeated: true });
  const next = await (await send("b".repeat(32))).json();
  assert.notEqual(first.id, next.id);
  assert.equal(db.prepare("SELECT count(*) AS n FROM checks WHERE student_id=11").get().n, 2);
  assert.deepEqual(deleted, []);
});

test("无权限的请求不留下记录", async t => {
  const { db, env } = setup(t);
  const jobs = [];
  const result = await worker.fetch(new Request("https://example.test/api/admin/recycle?value=secret"), env, { waitUntil: job => jobs.push(job) });
  assert.equal(result.status, 401);
  await Promise.all(jobs);
  assert.equal(db.prepare("SELECT count(*) AS n FROM operation_logs").get().n, 0);
});

test("辅导员只能恢复自己专业的学生，恢复结果与访问审计可查询", async t => {
  const { db, env } = setup(t);
  const token = "a".repeat(64);
  db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,8,'2099-01-01T00:00:00Z')")
    .run(createHash("sha256").update(token).digest("hex"));
  db.exec("UPDATE users SET deleted_at=CURRENT_TIMESTAMP WHERE id IN (11,13)");
  const call = async (endpoint, body) => {
    const jobs = [];
    const response = await worker.fetch(new Request("https://example.test/api/admin/" + endpoint, {
      method: body ? "POST" : "GET",
      headers: { cookie: "session=" + token, origin: "https://example.test", "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {})
    }), env, { waitUntil: job => jobs.push(job) });
    await Promise.all(jobs);
    return response;
  };
  const listed = await (await call("recycle")).json();
  assert.deepEqual(listed.accounts.map(account => account.id), [11]);
  assert.equal((await call("recycle/restore", { userId: 13 })).status, 404);
  assert.equal((await call("recycle/restore", { userId: 11 })).status, 200);
  assert.equal(db.prepare("SELECT deleted_at FROM users WHERE id=11").get().deleted_at, null);
  const logs = await (await call("operation-logs")).json();
  assert.ok(logs.logs.some(row => row.action === "restore_account" && row.targets === "11"));
});
