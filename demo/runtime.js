import JSZip from "jszip";
import application from "../worker.js";

export class MemoryDatabase {
  constructor(sqlite) { this.sqlite = sqlite; }
  prepare(sql) {
    const db = this.sqlite;
    const statement = (args = []) => ({
      bind(...values) { return statement(values); },
      async all() {
        const query = db.prepare(sql);
        try {
          query.bind(args);
          const results = [];
          while (query.step()) results.push(query.getAsObject());
          return { results };
        } finally { query.free(); }
      },
      async first() { return (await this.all()).results[0] ?? null; },
      async run() {
        db.run(sql, args);
        return { meta: { changes: db.getRowsModified(), last_row_id: db.exec("SELECT last_insert_rowid()")[0]?.values[0][0] || 0 } };
      }
    });
    return statement();
  }
  async batch(statements) {
    this.sqlite.run("BEGIN IMMEDIATE");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.sqlite.run("COMMIT");
      return results;
    } catch (error) { this.sqlite.run("ROLLBACK"); throw error; }
  }
}

class MemoryFiles {
  objects = new Map();
  async put(key, value) { this.objects.set(key, await new Response(value).arrayBuffer()); }
  async get(key) { const value = this.objects.get(key); return value ? { body: value.slice(0) } : null; }
  async delete(key) { this.objects.delete(key); }
}

const hex = bytes => [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, "0")).join("");
const digest = text => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then(hex);
const identities = { admin: 1, counselor: 2, student: 10 };

export async function createDemoRuntime(SQL, migrations) {
  const sqlite = new SQL.Database();
  sqlite.run("PRAGMA foreign_keys=OFF");
  for (const migration of migrations) sqlite.run(migration);
  sqlite.run("PRAGMA foreign_keys=ON");
  const DB = new MemoryDatabase(sqlite), FILES = new MemoryFiles();
  sqlite.run(`
    INSERT INTO departments(id,name) VALUES(1,'理学院（演示）');
    INSERT INTO grades(id,college_id,name) VALUES(1,1,'2025级'),(2,1,'2024级');
    INSERT INTO majors(id,college_id,grade_id,name) VALUES(1,1,1,'信息与计算科学'),(2,1,1,'应用物理学'),(3,1,2,'信息与计算科学');
    INSERT INTO classes(id,major_id,name) VALUES(1,1,'A班'),(2,1,'B班'),(3,2,'A班'),(4,3,'A班');
  `);
  const people = [
    [1,'demo-admin','admin','演示管理员',null,null,null],
    [2,'demo-counselor','counselor','演示辅导员',1,null,null],
    [10,'20250001','student','林晓（演示）',1,1,1],
    [11,'20250002','student','陈亦（演示）',1,1,1],
    [12,'20250003','student','周宁（演示）',1,1,2],
    [13,'20250004','student','许晨（演示）',1,2,3],
    [14,'20240001','student','叶青（演示）',2,3,4]
  ];
  for (const [id,username,role,name,grade,major,cls] of people) {
    await DB.prepare("INSERT INTO users(id,username,password_salt,password_verifier,role,name,department_id,grade_id,major_id,class_id) VALUES(?,?,?, ?,?,?,1,?,?,?)")
      .bind(id,username,"a".repeat(32),"b".repeat(64),role,name,grade,major,cls).run();
    if (role === "student") {
      const stage = id === 11 ? "activist" : id === 14 ? "development-target" : "application";
      const node = await DB.prepare("SELECT slug FROM nodes WHERE stage_slug=? ORDER BY position LIMIT 1").bind(stage).first();
      await DB.prepare("INSERT INTO profiles(user_id,name,student_no,major,grade,current_stage_slug,current_node_slug,applied_at,node_entered_at) VALUES(?,?,?,?,?,?,?,?,?)")
        .bind(id,name,username,major === 2 ? "应用物理学" : "信息与计算科学",grade === 2 ? "2024级" : "2025级",stage,node.slug,"2025-09-20",new Date().toISOString()).run();
      await DB.prepare("INSERT INTO material_records(student_id,material_id,status) SELECT ?,id,'未交' FROM materials").bind(id).run();
      await DB.prepare("INSERT INTO notifications(student_id,kind,title,content) VALUES(?,'manual','欢迎体验培养档案','这是一条演示通知。你可以尝试查看材料、提交文件和切换身份，刷新后所有修改都会清空。')").bind(id).run();
    }
  }
  const document = new JSZip();
  document.file("[Content_Types].xml",'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  document.file("_rels/.rels",'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  document.file("word/document.xml",'<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>演示材料：入党申请书</w:t></w:r></w:p><w:p><w:r><w:t>本文件仅用于展示上传、下载和审阅流程，不是正式表格或填写范文。</w:t></w:r></w:p></w:body></w:document>');
  const sample = await document.generateAsync({ type: "arraybuffer" });
  await FILES.put("demo/form.docx",sample);
  await DB.prepare("INSERT INTO form_templates(stage_slug,title,filename,r2_key,uploaded_by) VALUES('application','示例材料（非正式表格）','演示材料.docx','demo/form.docx',1)").run();
  const material = await DB.prepare("SELECT id FROM materials WHERE stage_slug='application' ORDER BY id LIMIT 1").first();
  await FILES.put("demo/student.docx",sample);
  await DB.prepare("INSERT INTO checks(student_id,material_id,r2_key,filename,review_status,monitor_approved) VALUES(10,?,'demo/student.docx','林晓-演示材料.docx','待审阅',1)").bind(material.id).run();
  await DB.prepare("UPDATE material_records SET status='已交',r2_key='demo/student.docx',filename='林晓-演示材料.docx',submitted_at=CURRENT_TIMESTAMP WHERE student_id=10 AND material_id=?").bind(material.id).run();
  await DB.prepare("INSERT INTO material_deadlines(material_id,scope_type,scope_id,deadline) VALUES(?,'grade',1,?)")
    .bind(material.id,new Date(Date.now()+7*86400000).toISOString().slice(0,10)+" 23:59").run();
  const tokens = {};
  for (const [role,id] of Object.entries(identities)) {
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    await DB.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)").bind(await digest(token),id,new Date(Date.now()+86400000).toISOString()).run();
    tokens[role] = token;
  }
  // This pepper is generated per tab, protects only synthetic data, and is never a production credential.
  const env = { DB,FILES,AUTH_PEPPER:hex(crypto.getRandomValues(new Uint8Array(32))),DEEPSEEK_API_KEY:"local-demo-only",USER_AI_DAILY_LIMIT:"0" };
  let role = null;
  return {
    sqlite, env,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/api/demo/login" && request.method === "POST") {
        const data = await request.json();
        if (!Object.hasOwn(identities,data.role)) return Response.json({ok:false,error:"请选择演示身份"},{status:400});
        role = data.role;
        await DB.prepare("UPDATE users SET must_change_password=0 WHERE id=?").bind(identities[role]).run();
        await DB.prepare("INSERT OR REPLACE INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)")
          .bind(await digest(tokens[role]),identities[role],new Date(Date.now()+86400000).toISOString()).run();
        return Response.json({ok:true,role});
      }
      if (!url.pathname.startsWith("/api/")) return new Response("Not found",{status:404});
      if (!role) return Response.json({ok:false,error:"请先选择演示身份"},{status:401});
      if (url.pathname === "/api/logout") { role=null; return Response.json({ok:true}); }
      if (["/api/login","/api/register","/api/bootstrap","/api/change-password","/api/auth/challenge"].includes(url.pathname)) {
        return Response.json({ok:false,error:"演示站无需账号和密码，请使用顶部的切换身份。"},{status:400});
      }
      // A demo never accepts credentials, session tokens, or source IPs from the browser.
      const headers = new Headers(request.headers);
      headers.set("cookie","session="+tokens[role]+"; device="+"d".repeat(32));
      headers.set("origin",url.origin);
      headers.set("cf-connecting-ip","127.0.0.1");
      const jobs=[];
      // Browser Request constructors strip Cookie headers. Keep synthetic auth in a local-only
      // request facade; this object is passed directly to the application and is never fetched.
      const localRequest = new Proxy(request,{get(target,key){
        if(key === "headers") return headers;
        const value=Reflect.get(target,key,target);
        return typeof value === "function" ? value.bind(target) : value;
      }});
      const response = await application.fetch(localRequest,env,{waitUntil:job=>jobs.push(job)});
      await Promise.allSettled(jobs);
      return response;
    }
  };
}
