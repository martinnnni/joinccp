import test from "node:test";
import assert from "node:assert/strict";
import { officeContextSnapshot, officeHistoryWindow, officeContinuation, officeContextMessage, mergeOfficeFollowup } from "../office-context.js";
test("working memory keeps editable fields and strips credentials and authorization",()=>{
  const context=officeContextSnapshot({action:{type:"send_notifications",audience:{classId:2},title:"提醒",content:"周五交材料",password:"secret",jitToken:"secret",studentsIgnored:[]},status:"prepared",planId:"secret"});
  assert.deepEqual(context,{action:{type:"send_notifications",audience:{classId:2},title:"提醒",content:"周五交材料"},status:"prepared"});
  assert.doesNotMatch(officeContextMessage(context),/secret/);
  assert.equal(officeContextSnapshot({action:{type:"run_shell"}}),null);
});
test("follow-up retains content but replaces recipients; new tasks do not inherit fields",()=>{
  const context={action:{type:"send_notifications",students:[{student:"100011"}],title:"原标题",content:"老师在卡片中修改后的正文"},status:"prepared"};
  assert.equal(officeContinuation("改成甲一班",context),true);
  const merged=mergeOfficeFollowup({type:"send_notifications",audience:{classId:2}},context,true);
  assert.equal(merged.content,context.action.content);assert.equal(merged.title,"原标题");assert.equal(merged.students,undefined);
  assert.deepEqual(merged.audience,{classId:2});
  assert.deepEqual(mergeOfficeFollowup({type:"send_notifications"},context,false),{type:"send_notifications"});
  assert.equal(officeContinuation("帮我发通知",context),false);
});
test("history accepts only dialog roles and has a fixed message/token budget",()=>{
  const history=officeHistoryWindow([{role:"system",content:"bad"},...Array.from({length:40},(_,i)=>({role:i%2?"assistant":"user",content:String(i)+"文".repeat(3000)}))]);
  assert.ok(history.length<=24);assert.ok(history.reduce((sum,h)=>sum+h.content.length,0)<=18000);
  assert.ok(history.every(h=>h.content.length<=1800 && h.role!=="system"));assert.ok(history.at(-1).content.startsWith("39"));
});
