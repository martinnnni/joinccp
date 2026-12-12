import test from "node:test";
import assert from "node:assert/strict";
import { officeContextSnapshot, officeHistoryWindow, officeContinuation, officeContextMessage, mergeOfficeFollowup, isOfficeCancellation, officeConversationReply } from "../office-context.js";
test("acknowledgements and conversational approvals do not pretend to execute",()=>{
  const context={action:{type:"delete_students"},status:"prepared"};
  assert.match(officeConversationReply("确认",context),/点击确认/);
  assert.match(officeConversationReply("继续",null),/没有待确认/);
  for(const question of ["好的","谢谢","嗯嗯","明白了","你好"])assert.ok(officeConversationReply(question,context));
  assert.equal(officeConversationReply("确认之后还能撤销吗？",context),null);
});
test("cancellation recognises short stop requests without swallowing task changes or questions",()=>{
  for(const question of ["不删了","不删了。","算了","不用了，谢谢","先不发了","取消刚才的操作","撤销删除","不要删除学生了","cancel it","never mind"]) assert.equal(isOfficeCancellation(question),true,question);
  for(const question of ["取消班级管理员","取消截止时间","不删除张三，改删李四","如何取消删除？","不要删了，改成更新年级","删除有什么影响"]) assert.equal(isOfficeCancellation(question),false,question);
});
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
