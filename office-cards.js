export const OFFICE_CARD_LABELS = {
  send_notifications: "发送站内通知", register_students: "登记学生账号", update_students: "批量更新学生档案",
  advance_students: "推进培养阶段", review_materials: "批量审阅材料", delete_students: "学生移入回收站",
  reset_password: "重置学生密码", reset_passwords: "批量重置学生密码", upload_forms: "上传资料下载区", upload_student_files: "归档学生材料",
  set_deadline: "设置材料截止时间", set_monitor: "设置 / 取消班级管理员", create_class: "新建班级",
  list_students: "查询学生", list_submissions: "查询提交记录", list_counselors: "查询辅导员",
  register_counselors: "登记辅导员账号", delete_counselors: "辅导员移入回收站", create_invites: "生成辅导员邀请码",
  create_department: "新建学院", create_grade: "新建年级", create_major: "新建专业"
};
export const OFFICE_READ_ACTIONS = new Set(["list_students", "list_submissions", "list_counselors"]);
export function officeRequestKind(question) {
  const text = String(question || "").trim();
  const explicitTask = /(?:帮我|替我|为我|请你|现在就|立即|直接).*(?:删除|发送|通知|登记|注册|更新|修改|上传|推进|重置|设置|取消)/.test(text);
  if (!explicitTask && (/^(?:(?:请问|我想知道|我想问|想问一下|请告诉我|能否告诉我)[，,\s]*)?(?:怎么|如何|为什么|什么是|解释|介绍|说明|有哪些|有多少|是否|能否|能不能|可不可以)/.test(text)
    || /(?:有什么(?:用|意义|区别|限制|影响)|是什么(?:意思)?|如何操作|怎么操作|怎么使用)[？?。！!]*$/.test(text))) return "question";
  return inferOfficeAction(text) ? "operation" : "uncertain";
}
export function inferOfficeAction(question) {
  const text = String(question || "");
  if (/(?:设置|设为|任命|取消|撤销|更换).*(?:班长|班级管理员|学生管理员)/.test(text)) return "set_monitor";
  if (/(?:重置|重设|找回).{0,30}密码/.test(text)) return /全部|所有|批量|班|年级|专业/.test(text) ? "reset_passwords" : "reset_password";
  if (/(?:发|发送|群发|通知一下).*(?:通知|站内信|消息)|(?:通知|站内信).*(?:发给|发送)/.test(text)) return "send_notifications";
  if (/(?:设置|修改|更改|调整|清除|取消|延期|延长).*(?:截止|期限)|(?:截止|期限).*(?:改为|设为|延期)/.test(text)) return "set_deadline";
  if (/删除|移入回收站|批量移除/.test(text)) return /辅导员/.test(text) ? "delete_counselors" : "delete_students";
  if (/推进|下一阶段/.test(text)) return "advance_students";
  if (/审阅|审核|批量通过|退回.*材料/.test(text)) return "review_materials";
  if (/上传|归档|存放/.test(text)) return /表格|模板|下载区|资料下载/.test(text) ? "upload_forms" : "upload_student_files";
  if (/(?:生成|创建).*(?:邀请码|邀请)/.test(text)) return "create_invites";
  if (/(?:新增|新建|添加|创建).*(?:学院)/.test(text)) return "create_department";
  if (/(?:新增|新建|添加|创建).*(?:年级)/.test(text)) return "create_grade";
  if (/(?:新增|新建|添加|创建).*(?:专业)/.test(text)) return "create_major";
  if (/(?:新增|新建|添加|创建).*(?:班级|班)/.test(text)) return "create_class";
  if (/登记|注册|导入|自动注册|添加.*学生|新增.*学生/.test(text)) return /辅导员/.test(text) ? "register_counselors" : "register_students";
  if (/更新|修改|调整|更改|补充/.test(text)) return "update_students";
  return null;
}

export function seedOfficeCard(question, catalog = {}, files = [], proposed = null) {
  const text = String(question || "");
  const action = proposed ? JSON.parse(JSON.stringify(proposed)) : { type: inferOfficeAction(text) || "" };
  const grades = (catalog.grades || []).filter(g => text.includes(g.name) || /20\d{2}级/.test(g.name) && text.includes(g.name.slice(2)));
  const majors = (catalog.majors || []).filter(m => text.includes(m.name) && (!grades.length || grades.some(g => g.id === m.grade_id)));
  const classes = (catalog.classes || []).filter(c => text.includes(c.name) && (!majors.length || majors.some(m => m.id === c.major_id))
    && (!grades.length || (catalog.majors || []).some(m => m.id === c.major_id && grades.some(g => g.id === m.grade_id))));
  const people = (catalog.students || []).filter(s => {
    const no = String(s.student_no || "");
    return no && new RegExp("(?:^|\\D)" + no.replace(/[.*+?^${}()|[\]\\]/g,"\\$&") + "(?!\\d)").test(text)
      || s.name && text.includes(s.name) && (catalog.students || []).filter(p => p.name === s.name).length === 1;
  });
  const scopeTypes = new Set(["send_notifications", "delete_students", "advance_students", "update_students", "review_materials", "reset_passwords"]);
  if (scopeTypes.has(action.type) && Array.isArray(action.students) && !action.students.length) delete action.students;
  if (action.audience && !Object.keys(action.audience).length) delete action.audience;
  if (scopeTypes.has(action.type) && !action.students && !action.audience && !action.rows?.length) {
    if (people.length) action.students = people.map(s => ({ student: s.student_no }));
    else if (classes.length === 1) action.audience = { classId: classes[0].id };
    else if (majors.length === 1) action.audience = { majorId: majors[0].id };
    else if (grades.length === 1) action.audience = { gradeId: grades[0].id };
    else if (/全体|全部学生|所有学生/.test(text)) action.audience = { all: true };
  }
  if (!action.classId && classes.length === 1) action.classId = classes[0].id;
  if (!action.gradeId && grades.length === 1) action.gradeId = grades[0].id;
  if (!action.majorId && majors.length === 1) action.majorId = majors[0].id;
  if (["reset_password", "set_monitor"].includes(action.type) && !action.student && people.length === 1) action.student = people[0].student_no;
  if (action.type === "set_monitor" && /取消|撤销/.test(text)) action.remove = true;
  if (action.type === "set_deadline") {
    const material = (catalog.materials || []).filter(m => text.includes(m.name));
    if (!action.materialId && material.length === 1) action.materialId = material[0].id;
    if (/清除|取消/.test(text)) { action.clearDeadline = true; action.deadline = ""; }
    else if (!action.deadline) action.deadline = /\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?/.exec(text)?.[0] || "";
  }
  if (action.type === "send_notifications") {
    if (!action.title) action.title = /标题(?:为|是)?\s*[:：]\s*([^\n]+)/.exec(text)?.[1] || "";
    if (!action.content) action.content = /(?:正文|通知内容|内容)(?:为|是)?\s*[:：]\s*([\s\S]+)/.exec(text)?.[1]
      || /(?:发送?(?:一条|一个)?通知|发送?站内信|群发通知)[，,：:\s]+([\s\S]+)/.exec(text)?.[1] || "";
  }
  if (action.type === "review_materials") {
    if (!action.status && /通过|批准/.test(text)) action.status = "已通过";
    if (!action.status && /退回|不通过/.test(text)) action.status = "退回修改";
    if (/不通过/.test(text)) action.status = "退回修改";
  }
  if (["upload_forms", "upload_student_files"].includes(action.type) && !action.files?.length) {
    action.files = files.map(file => ({ filename: file.name, ...(action.type === "upload_forms" ? { title: file.name.replace(/\.[^.]+$/, ""), stageSlug: "" } : { student: "", materialName: "" }) }));
  }
  return action;
}
