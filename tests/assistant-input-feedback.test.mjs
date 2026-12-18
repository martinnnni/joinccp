import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { DatabaseSync } from "node:sqlite";
import { readFileSync,readdirSync } from "node:fs";
import { extractReviewText,DocumentInputError } from "../frontend/file-text.js";
import { mentorActionErrorText } from "../mentor-errors.js";
import { agentRoutes,mentorRoutes } from "../worker.js";

const student={id:7,role:"student"};
const req=(path,body)=>new Request("https://example.test"+path,{method:"POST",headers:{"content-type":"application/json",origin:"https://example.test"},body:JSON.stringify(body)});
function setup(t) {
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const dir=new URL("../migrations/",import.meta.url);
  for(const name of readdirSync(dir).filter(f=>f.endsWith(".sql")).sort())db.exec(readFileSync(new URL(name,dir),"utf8"));
  db.exec("INSERT INTO users(id,username,password_salt,password_verifier,role) VALUES(7,'student7','','','student'),(8,'student8','','','student')");
  for(const [n,uid,conv,status] of [[1,7,"current","pending"],[2,8,"current","pending"],[3,7,"current","done"],[4,7,"other","pending"],[5,7,"current","running"]]) {
    db.prepare("INSERT INTO student_plans(id,user_id,conversation_id,action_type,payload_json,payload_hash,preview,expires_at,status) VALUES(?,?,?,'prepare_submit',?,?,?,'2999-01-01T00:00:00.000Z',?)")
      .run(String(n).repeat(32),uid,conv,JSON.stringify({type:"prepare_submit",form:"contact",fields:{phone:"13800138000"}}),"b".repeat(64),"待确认预览",status);
  }
  const DB={prepare(sql){let params=[];const statement=db.prepare(sql);return {bind(...v){params=v;return this;},async first(){return statement.get(...params);},async all(){return {results:statement.all(...params)};},async run(){const r=statement.run(...params);return {meta:{changes:Number(r.changes)}};}};}};
  return {db,env:{DB,AGENT_ACTIONS_ENABLED:"false"}};
}
test("学生取消只过期本人本次对话待确认计划，不撤回已提交或正在执行的任务",async t=>{
  const {db,env}=setup(t);
  t.mock.method(globalThis,"fetch",()=>{throw new Error("取消不调用模型");});
  const response=await agentRoutes(req("/api/agent/plan",{question:"先不提交了",conversationId:"current"}),env,"/api/agent/plan",student);
  const result=await response.json();assert.equal(result.cancelled,true);assert.match(result.answer,/正在执行/);
  assert.ok(db.prepare("SELECT expires_at FROM student_plans WHERE id=?").get("1".repeat(32)).expires_at<"2999");
  for(const id of [2,3,4,5])assert.equal(db.prepare("SELECT expires_at FROM student_plans WHERE id=?").get(String(id).repeat(32)).expires_at,"2999-01-01T00:00:00.000Z");
  await assert.rejects(agentRoutes(req("/api/agent/execute",{planId:"1".repeat(32),payloadHash:"b".repeat(64)}),{...env,DEEPSEEK_API_KEY:"test",AGENT_ACTIONS_ENABLED:"true"},"/api/agent/execute",student),{status:409});
});
test("学生简短回复无需模型，口头确认不会提交",async t=>{
  const {env,db}=setup(t);t.mock.method(globalThis,"fetch",()=>{throw new Error("短回复不调用模型");});
  for(const question of ["好","嗯","谢谢","你好","确认","继续"]){
    const result=await (await agentRoutes(req("/api/agent/plan",{question}),env,"/api/agent/plan",student)).json();
    assert.equal(result.conversationOnly,true);assert.equal(result.plan,null);assert.doesNotMatch(result.answer,/办公助理|错误代码/);
  }
  assert.equal(db.prepare("SELECT status FROM student_plans WHERE id=?").get("1".repeat(32)).status,"pending");
});
test("学生确认与取消竞争时，执行加锁会再次校验有效期",async t=>{
  const {db,env}=setup(t),prepare=env.DB.prepare.bind(env.DB);
  env.DB.prepare=sql=>{
    const statement=prepare(sql);
    if(sql.startsWith("UPDATE student_plans SET status='running'")){
      const run=statement.run.bind(statement);
      statement.run=async()=>{db.prepare("UPDATE student_plans SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run("1".repeat(32));return run();};
    }
    return statement;
  };
  await assert.rejects(agentRoutes(req("/api/agent/execute",{planId:"1".repeat(32),payloadHash:"b".repeat(64)}),{...env,DEEPSEEK_API_KEY:"test",AGENT_ACTIONS_ENABLED:"true"},"/api/agent/execute",student),{status:409});
  assert.equal(db.prepare("SELECT status FROM student_plans WHERE id=?").get("1".repeat(32)).status,"pending");
});
test("扫描文档缺文字、文字过长与不支持的文件返回可处理提示，不调用模型",async t=>{
  t.mock.method(globalThis,"fetch",()=>{throw new Error("输入无效不调用模型");});
  for(const payload of [{filename:"scan.pdf",text:""},{filename:"long.docx",text:"文".repeat(20001)},{filename:"old.doc",text:"内容".repeat(20)}]){
    const result=await (await mentorRoutes(req("/api/mentor/review",payload),{},"/api/mentor/review",student)).json();
    assert.equal(result.route,"document_input_required");assert.ok(result.answer);assert.doesNotMatch(result.answer,/错误代码/);
  }
});
test("浏览器识别不了的附件抛明确输入类型，消息不混入内部异常",async()=>{
  for(const [name,bytes] of [["wrong.docx","this is not a Word archive"],["wrong.pdf","this is not a PDF document"],["old.doc","old format contents here"],["plain.txt","plain text contents here"]]){
    await assert.rejects(extractReviewText(new File([bytes],name)),e=>e instanceof DocumentInputError && e.message.length>3);
  }
  const zip=new JSZip();zip.file("other.xml","no document");
  await assert.rejects(extractReviewText(new File([await zip.generateAsync({type:"uint8array"})],"missing.docx")),DocumentInputError);
});
test("预览状态冲突给出重新预览提示，鉴权和真正服务错误仍保留代码",()=>{
  assert.match(mentorActionErrorText({status:409}),/重新生成预览/);
  assert.doesNotMatch(mentorActionErrorText({status:409}),/M-113/);
  for(const error of [{status:401},{status:403},{status:503,code:"M-106"}])assert.match(mentorActionErrorText(error),/错误代码 M-\d+。请将错误代码报告/);
});
test("提交时坏文件也返回正常输入提示，不暂存文件或继续生成计划",async()=>{
  const body=new FormData();body.append("file",new File(["this is not an office document"],"broken.docx"));
  const request=new Request("https://example.test/api/agent/upload",{method:"POST",headers:{origin:"https://example.test"},body});
  const env={DEEPSEEK_API_KEY:"test",FILES:{put(){throw new Error("坏文件不能保存");}},DB:{prepare(){throw new Error("坏文件不能入库");}}};
  const result=await (await agentRoutes(request,env,"/api/agent/upload",student)).json();
  assert.equal(result.inputRequired,true);assert.equal(result.file_ref,undefined);assert.match(result.answer,/重新另存/);
});
