import test from "node:test";
import assert from "node:assert/strict";
import { officeRequestKind, seedOfficeCard } from "../office-cards.js";
import { parseOfficePlan, officeMessages } from "../office-agent.js";

test("问题与命令分开，问使用方法不会触发操作", () => {
  for (const q of ["怎么发送通知？","我想知道怎么删除学生","删除学生有什么影响？","重置密码是什么？","请问如何删除学生？","批量推进有什么限制？","为什么我的材料没通过？"]) assert.equal(officeRequestKind(q),"question",q);
  for (const q of ["帮我发通知","把甲一班学生推进下一阶段","给100011重置密码","取消甲一班班级管理员"]) assert.equal(officeRequestKind(q),"operation",q);
});
test("不完整操作可生成草稿，严格模式仍拒绝执行空名单", () => {
  const raw=JSON.stringify({reply:"请核对",action:{type:"register_students",students:[],classId:"",role:"admin"}});
  assert.deepEqual(parseOfficePlan(raw,{partial:true}).action,{type:"register_students",students:[],classId:""});
  assert.throws(()=>parseOfficePlan(raw));
  assert.throws(()=>parseOfficePlan('{"reply":"","action":{"type":"shell"}}',{partial:true}));
  assert.throws(()=>parseOfficePlan('{"reply":"","action":{"type":"register_students","students":{}}}',{partial:true}));
  assert.match(officeMessages("发通知","",[],"counselor",{},[],[],{editable:true})[1].content,/纯提问.*不生成 action/);
});
test("明确范围与正文预填，重名班级不猜范围", () => {
  const catalog={grades:[{id:2,name:"2026级"}],majors:[{id:4,name:"数学",grade_id:2}],classes:[{id:7,name:"A班",major_id:4},{id:8,name:"A班",major_id:5}],students:[{name:"张三",student_no:"100011"}]};
  const card=seedOfficeCard("给数学A班发通知，标题：材料提醒\n正文：周五前交思想汇报",catalog);
  assert.deepEqual(card.audience,{classId:7});
  assert.equal(card.title,"材料提醒");assert.equal(card.content,"周五前交思想汇报");
  assert.equal(seedOfficeCard("给A班发通知",catalog).audience,undefined);
  assert.equal(seedOfficeCard("请重置100011的密码",catalog).student,"100011");
  assert.equal(seedOfficeCard("给1000112重置密码",catalog).student,undefined);
});
