// Deterministic, explicitly labelled examples; no API key, network call, or uploaded text leaves the tab.
export function demoModel(payload) {
  const system=payload.messages?.[0]?.content || "";
  const question=payload.messages?.at(-1)?.content || "";
  if (system.includes("意图分类器")) return JSON.stringify({intent:"business",reason:"演示公开资料检索"});
  if (system.includes("识别党员发展材料")) return JSON.stringify({materialId:null,reason:"演示模式不作真实材料识别"});
  if (system.includes("材料填写审查助手")) return JSON.stringify({summary:"这是本地文件检查流程演示，不代表实际 AI 审查结论。",typos:[],issues:[],limitations:"演示站不连接 DeepSeek，未检查错别字和填写规范。正式检查请使用 cauc.pw。"});
  if (system.includes("办公助理")) {
    let action=null;
    const student=/(202[45]000[1-4])/.exec(question)?.[1];
    if (/重置.*密码/.test(question) && student) action={type:"reset_password",student};
    else if (/删除/.test(question) && student) action={type:"delete_students",students:[{student}]};
    else if (/推进|下一阶段/.test(question) && student) action={type:"advance_students",students:[{student}]};
    else if (/学生|名单|档案/.test(question) && !/新增|注册|登记/.test(question)) action={type:"list_students",audience:{all:true}};
    else if (/提交|待审|材料/.test(question) && !/上传/.test(question)) action={type:"list_submissions",pendingOnly:true};
    return JSON.stringify({reply:action ? "【本地演示】请查看下方操作预览。确认后的变化仅保留在本次页面中，刷新即还原。" : "【本地演示】可试试“查看学生名单”“查看待审材料”“重置20250001的密码”。也可上传名单体验登记预览，或在工作台操作。这里不连接真实 AI，数据均为虚构。",action});
  }
  if (system.includes("负责为当前登录学生本人完成站内操作")) {
    const section=/通知/.test(question) ? "notifications" : /材料|已交|未交/.test(question) ? "materials" : "profile";
    return JSON.stringify({reply:"【本地演示】以下是当前虚构学生的实时页面摘要，修改后可再次查询；刷新即还原。",action:{type:"read_summary",section}});
  }
  const evidence=payload.messages?.find(m=>m.role==="system" && /检索|资料/.test(m.content) && m!==payload.messages[0])?.content || "";
  return "【本地演示回答，不连接 DeepSeek】\n\n可以在“我的档案”查看培养阶段和材料状态，在“资料下载”获取示例文件，在“材料提交”体验上传流程。\n\n"+(evidence ? "本次问答已进入知识库检索流程，正式站会结合检索资料生成回答。" : "涉及校内正式规定，请以辅导员和学校发布的要求为准。")+"\n\n所有示例和操作仅保留在本次页面中，刷新即还原。";
}
