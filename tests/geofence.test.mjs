import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { addressNumber, compileMainlandRanges, loadMainlandGate, regionBlockedResponse, regionWarning, regionWarningEnglish, regionDeniedAudit } from "../server/geofence.mjs";

test("大陆 IPv4/IPv6 可访问，港澳台、海外和未知地址被拒绝", () => {
  const matches = loadMainlandGate();
  for (const ip of ["114.114.114.114","39.106.66.43","223.5.5.5","2400:3200::1"]) assert.equal(matches(ip),true,ip);
  for (const ip of ["8.8.8.8","1.36.0.1","202.175.0.1","168.95.1.1","2001:4860:4860::8888","2001:b000::1","10.0.0.1","fd00::1","local","garbage"]) assert.equal(matches(ip),false,ip);
  assert.equal(matches("127.0.0.1"),true);
});
test("IPv6 缩写、IPv4 映射地址不能绕过地理检查", () => {
  assert.equal(addressNumber("2001:db8::1").value,addressNumber("2001:0db8:0000:0000:0000:0000:0000:0001").value);
  assert.deepEqual(addressNumber("::ffff:8.8.8.8"),addressNumber("8.8.8.8"));
  assert.deepEqual(addressNumber("::ffff:0808:0808"),addressNumber("8.8.8.8"));
  const matches=loadMainlandGate();
  assert.equal(matches("::ffff:0808:0808"),false);
  assert.equal(matches("::ffff:114.114.114.114"),true);
  assert.equal(addressNumber("8.8.8.8,114.114.114.114"),null);
});
test("只放行指定 IP，不扩展到相邻地址或整个网段", () => {
  const allowed=loadMainlandGate();
  assert.equal(allowed("103.85.24.220"),true);
  assert.equal(allowed("::ffff:103.85.24.220"),true);
  assert.equal(allowed("103.85.24.219"),false);
  assert.equal(allowed("103.85.24.221"),false);
});
test("IP 区间边界完整，损坏或乱序的数据库拒绝加载", () => {
  const rows=JSON.parse(readFileSync(new URL("../server/geo/cn-ranges.json",import.meta.url)));
  const matches=compileMainlandRanges(rows);
  const [low,high]=rows.v4[10].map(x=>BigInt("0x"+x));
  const asIp=n=>[24n,16n,8n,0n].map(shift=>Number((n>>shift)&255n)).join(".");
  assert.equal(matches(asIp(low)),true);assert.equal(matches(asIp(high)),true);
  assert.throws(()=>compileMainlandRanges({...rows,v4:[rows.v4[1],rows.v4[0]]}));
  assert.throws(()=>compileMainlandRanges({...rows,v6:[]}));
  const missing=loadMainlandGate(new URL("./missing-geo-database.json",import.meta.url));
  assert.equal(missing("114.114.114.114"),false);
});
test("拦截页显示指定红色警告，禁止缓存和嵌入", async () => {
  const response=regionBlockedResponse();
  assert.equal(response.status,403);
  assert.equal(response.headers.get("cache-control"),"no-store");
  assert.match(response.headers.get("content-security-policy"),/frame-ancestors 'none'/);
  const html=await response.text();
  assert.ok(html.includes(regionWarning));assert.match(html,/color:#b42332/);
  assert.ok(html.includes(regionWarningEnglish));assert.match(html,/lang="en"/);
  assert.match(html,/https:\/\/db-ip\.com/);
});
test("拒绝日志包含时间、实际 IP 与请求信息，不保留查询参数", () => {
  const record=regionDeniedAudit("8.8.8.8","GET","/api/config?token=private&password=secret",new Date("2026-12-11T04:00:00Z"));
  assert.deepEqual(record,{event:"mainland_access_denied",time:"2026-12-11T04:00:00.000Z",ip:"8.8.8.8",method:"GET",path:"/api/config",status:403,reason:"non_mainland_or_unknown"});
  assert.doesNotMatch(JSON.stringify(record),/private|secret|password|token/);
});
test("真实 HTTP 网关先拦截页面、资源和所有 API；地区请求头不能放行", async t => {
  const temporary=mkdtempSync(join(tmpdir(),"joinccp-geofence-"));
  const probe=createServer();await new Promise(done=>probe.listen(0,"127.0.0.1",done));
  const port=probe.address().port;await new Promise(done=>probe.close(done));
  const entry=fileURLToPath(new URL("../server/index.mjs",import.meta.url));
  const child=spawn(process.execPath,[entry],{env:{...process.env,HOST:"127.0.0.1",PORT:String(port),DATA_DIR:temporary,DATABASE_PATH:join(temporary,"site.sqlite"),FILES_DIR:join(temporary,"files"),ALLOWED_HOSTS:"127.0.0.1",DEEPSEEK_API_KEY:""},stdio:["ignore","pipe","pipe"]});
  let logs="";child.stderr.on("data",chunk=>{logs+=chunk.toString();});
  t.after(async()=>{
    if(child.exitCode===null&&!child.signalCode){const exited=once(child,"exit");child.kill();await exited;}
    assert.ok(resolve(temporary).startsWith(resolve(tmpdir())+sep));rmSync(temporary,{recursive:true,force:true});
  });
  await new Promise((done,fail)=>{
    const timeout=setTimeout(()=>fail(Error("Gateway startup timeout")),15000);
    child.stdout.on("data",chunk=>{if(chunk.toString().includes("listening")){clearTimeout(timeout);done();}});
    child.on("error",error=>{clearTimeout(timeout);fail(error);});
    child.on("exit",code=>{clearTimeout(timeout);if(code)fail(Error("Gateway stopped: "+code));});
  });
  const base="http://127.0.0.1:"+port;
  for(const path of ["/","/app.js","/api/config","/api/mentor","/api/checks/1/file"]){
    const denied=await fetch(base+path,{headers:{"x-real-ip":"8.8.8.8","cf-ipcountry":"CN","x-forwarded-for":"114.114.114.114"}});
    assert.equal(denied.status,403,path);assert.ok((await denied.text()).includes(regionWarning));
  }
  const post=await fetch(base+"/api/login",{method:"POST",headers:{"x-real-ip":"168.95.1.1","content-type":"application/json"},body:"{}"});
  assert.equal(post.status,403);
  const head=await fetch(base+"/",{method:"HEAD",headers:{"x-real-ip":"1.36.0.1"}});
  assert.equal(head.status,403);assert.equal(await head.text(),"");
  const malformed=await fetch(base+"/",{headers:{"x-real-ip":"not-an-ip"}});assert.equal(malformed.status,403);
  assert.equal((await fetch(base+"/",{headers:{"x-real-ip":"114.114.114.114"}})).status,200);
  assert.equal((await fetch(base+"/api/config",{headers:{"x-real-ip":"2400:3200::1"}})).status,200);
  assert.equal((await fetch(base+"/",{headers:{"x-real-ip":"103.85.24.220"}})).status,200);
  const exemptGuest=await fetch(base+"/api/office/plan",{method:"POST",headers:{"x-real-ip":"103.85.24.220",origin:base,"content-type":"application/json"},body:"{}"});
  assert.equal(exemptGuest.status,401);
  await new Promise(done=>setTimeout(done,50));
  const deniedRecords=logs.split("\n").filter(line=>line.startsWith('{"event":"mainland_access_denied"')).map(line=>JSON.parse(line));
  assert.equal(deniedRecords.length,8);
  assert.ok(deniedRecords.some(row=>row.ip==="8.8.8.8"&&row.path==="/api/checks/1/file"&&row.status===403));
});
