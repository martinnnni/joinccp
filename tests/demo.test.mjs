import test from "node:test";
import assert from "node:assert/strict";
import { readFile,readdir } from "node:fs/promises";
import initSqlJs from "sql.js";
import { createDemoRuntime } from "../demo/runtime.js";
import { demoModel } from "../demo/model.js";
import demoSite from "../demo/cloudflare.js";

const SQL=await initSqlJs();
const migrations=await Promise.all((await readdir("migrations")).filter(n=>/^\d+.*\.sql$/.test(n)).sort().map(n=>readFile("migrations/"+n,"utf8")));
const req=(path,body)=>new Request("https://joinccp.martinzhang.asia"+path,{method:body ? "POST" : "GET",...(body ? {headers:{"content-type":"application/json"},body:JSON.stringify(body)} : {})});

test("演示的三个免密码身份复用真实页面 API，数据完全独立",async t=>{
  const runtime=await createDemoRuntime(SQL,migrations);
  t.after(()=>runtime.sqlite.close());
  for(const role of ["admin","counselor","student"]){
    assert.equal((await runtime.fetch(req("/api/demo/login",{role}))).status,200);
    const me=await (await runtime.fetch(req("/api/me"))).json();
    assert.equal(me.user.role,role);
    assert.match(me.user.name,/演示/);
    assert.equal(me.user.must_change_password,0);
    assert.equal((await runtime.fetch(req(role==="student" ? "/api/profile" : "/api/admin/dashboard"))).status,200);
  }
  assert.equal((await runtime.fetch(req("/api/admin/dashboard"))).status,403);
  assert.equal((await runtime.fetch(req("/api/demo/login",{role:"root"}))).status,400);
});

test("演示上传与修改只保留在当前运行时，新页面重建即清空",async t=>{
  const one=await createDemoRuntime(SQL,migrations),two=await createDemoRuntime(SQL,migrations);
  t.after(()=>{one.sqlite.close();two.sqlite.close();});
  await one.fetch(req("/api/demo/login",{role:"admin"}));
  const response=await one.fetch(req("/api/admin/notifications",{title:"本地修改标记",content:"演示通知",audience:{all:true}}));
  assert.equal(response.status,201);
  assert.equal((await one.env.DB.prepare("SELECT count(*) AS n FROM notifications WHERE title='本地修改标记'").first()).n,5);
  assert.equal((await two.env.DB.prepare("SELECT count(*) AS n FROM notifications WHERE title='本地修改标记'").first()).n,0);
  await one.env.FILES.put("private-test",new TextEncoder().encode("example"));
  assert.ok(await one.env.FILES.get("private-test"));
  assert.equal(await two.env.FILES.get("private-test"),null);
  await one.fetch(req("/api/demo/login",{role:"student"}));
  const form=new FormData();
  form.set("materialId","1");form.set("results","[]");
  form.set("file",new File([new Uint8Array([255,216,255,224,0,16,74,70])],"演示照片.jpg",{type:"image/jpeg"}));
  const uploaded=await one.fetch(new Request("https://joinccp.martinzhang.asia/api/checks",{method:"POST",body:form}));
  assert.equal(uploaded.status,201);
  assert.equal((await one.env.DB.prepare("SELECT COUNT(*) AS n FROM checks").first()).n,2);
  assert.equal((await two.env.DB.prepare("SELECT COUNT(*) AS n FROM checks").first()).n,1);
  await one.fetch(req("/api/logout",{}));
  assert.equal((await one.fetch(req("/api/me"))).status,401);
  await one.fetch(req("/api/demo/login",{role:"admin"}));
  assert.equal((await one.fetch(req("/api/me"))).status,200);
});

test("演示下载文件由内存提供，Cloudflare 服务端不提供业务 API",async t=>{
  const runtime=await createDemoRuntime(SQL,migrations);t.after(()=>runtime.sqlite.close());
  await runtime.fetch(req("/api/demo/login",{role:"student"}));
  const response=await runtime.fetch(req("/api/forms/1/file"));
  assert.equal(response.status,200);
  assert.match(response.headers.get("content-disposition"),/attachment/);
  assert.ok((await response.arrayBuffer()).byteLength>100);
  const unavailable=await demoSite.fetch(req("/api/demo/login",{role:"admin"}),{});
  assert.equal(unavailable.status,404);
});

test("演示模型明确标示模拟，管理操作仍生成真实确认草案",()=>{
  const reply=JSON.parse(demoModel({messages:[{role:"system",content:"办公助理"},{role:"user",content:"重置20250001的密码"}]}));
  assert.match(reply.reply,/本地演示/);
  assert.deepEqual(reply.action,{type:"reset_password",student:"20250001"});
  assert.match(demoModel({messages:[{role:"system",content:"成长导师"}]}),/不连接 DeepSeek/);
});
