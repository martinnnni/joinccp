import { OFFICE_CARD_LABELS } from "../office-cards.js";

// Drafts are editable UI state. The server creates a fresh immutable authorization only after preview.
export function officeCardEditor({ draft, catalog, files = [], make, post, onPlan, invalidate, onError, alive, onContext = () => {} }) {
  let action = structuredClone(draft), revision = 0, attachments = files.slice(), sending = false, cancelled = false;
  const host = make("section", {className:"office-task-card", "aria-label":"可编辑操作卡片"});
  const body = make("div", {className:"office-task-fields"});
  const feedback = make("div", {className:"office-task-feedback", role:"status", "aria-live":"polite"});
  const preview = make("div", {className:"office-task-result"});
  const title = make("h3",{text:OFFICE_CARD_LABELS[action.type] || "选择操作"});
  const status = make("span",{className:"office-task-status",text:"待完善"});
  const sync = state => { host.dataset.state=state; status.textContent=({editing:"待完善",prepared:"待确认",executed:"已完成",failed:"待重试"})[state];onContext({action,status:state}); };
  const changed = () => { revision++; invalidate(); preview.replaceChildren(); feedback.textContent = ""; feedback.classList.remove("has-error");sync("editing"); };
  host.addEventListener("office-cancel",()=>{
    if(host.dataset.state==="executed")return;
    cancelled=true;revision++;host.dataset.state="cancelled";status.textContent="已取消";
    host.querySelectorAll("input,select,textarea,button").forEach(control=>control.disabled=true);
    preview.replaceChildren();feedback.classList.remove("has-error");feedback.textContent="此操作已取消。如需重新处理，请在聊天中发起新任务。";
  });
  const label = (text, control, wide = false) => make("label", {className:"office-task-field" + (wide ? " office-task-wide" : "")}, make("span",{text}), control);
  function input(text, value, set, type="text", wide=false) {
    const el = make(type === "textarea" ? "textarea" : "input", type === "textarea" ? {rows:3, "aria-label":text} : {type, "aria-label":text});
    el.value = value ?? "";
    el.addEventListener("input", () => {set(el.value); changed();});
    return label(text,el,wide);
  }
  function choice(text,value,items,set,empty="请选择",wide=false) {
    const el = make("select",{"aria-label":text},make("option",{value:"",text:empty}), ...items.map(([id,name])=>make("option",{value:id,text:name})));
    el.value = value ?? "";
    el.addEventListener("change",()=>{set(el.value);changed();});
    return label(text,el,wide);
  }
  const stages = () => catalog.stages.map(s=>[s.slug,s.name]);
  const materials = () => catalog.materials.map(m=>[m.name,m.name]);
  const grades = () => catalog.grades.map(g=>[g.id,g.name]);
  const majors = () => catalog.majors.map(m=>[m.id,[catalog.grades.find(g=>g.id===m.grade_id)?.name,m.name].filter(Boolean).join(" · ")] );
  const classes = () => catalog.classes.map(c=>[c.id,[majors().find(m=>String(m[0])===String(c.major_id))?.[1],c.name].filter(Boolean).join(" · ")]);
  const students = () => catalog.students.map(s=>[s.student_no,s.name+"（"+s.student_no+"）"]);
  const selectField = (key,text,items,target=action,empty="请选择") => choice(text,target[key],items,v=>{ if(v) target[key]= /Id$/.test(key)?Number(v):v; else delete target[key];},empty);
  function scope() {
    const section = make("div",{className:"office-task-scope office-task-wide"});
    const options = make("div",{className:"office-task-fields"});
    const selected = Array.isArray(action.students) ? "students" : ["classId","majorId","gradeId"].find(k=>action.audience?.[k]) || (action.audience?.all ? "all" : action.audience?.stageSlug ? "stageSlug" : "");
    const scopeOptions = [["students","指定学生"],["classId","按班级"],["majorId","按专业"],["gradeId","按年级"],["stageSlug","按培养阶段"],["all","全部可管理学生"]].filter(([key]) => action.type !== "set_deadline" || !["students","stageSlug"].includes(key));
    const picker = choice("操作范围",selected,scopeOptions,v=>{
      delete action.rows; delete action.students; delete action.audience;
      if(v==="students") action.students=[]; else if(v) action.audience=v==="all"?{all:true}:{};
      renderScope(v);
    });
    function renderScope(kind) {
      options.replaceChildren();
      if(kind==="students") {
        options.append(input("姓名或学号（每行一人，可粘贴名单）",(action.students||[]).map(s=>s.student).join("\n"),v=>{action.students=v.split(/[\n,，;；]+/).map(v=>v.trim()).filter(Boolean).map(student=>({student}));},"textarea",true));
        const quick = choice("选择学生加入名单","",students(),v=>{
          if(v && !action.students.some(s=>s.student===v)) action.students.push({student:v});
          renderScope(kind);
        },"可搜索输入框或从这里添加",true);
        options.append(quick);
      } else if (["classId","majorId","gradeId"].includes(kind)) options.append(selectField(kind,{classId:"班级",majorId:"专业",gradeId:"年级"}[kind],({classId:classes,majorId:majors,gradeId:grades}[kind])(),action.audience));
      if(kind && kind!=="students" && action.type !== "set_deadline") options.append(choice(kind==="stageSlug"?"培养阶段":"培养阶段（可选）",action.audience.stageSlug,stages(),v=>{if(v)action.audience.stageSlug=v;else delete action.audience.stageSlug;},kind==="stageSlug"?"请选择阶段":"全部阶段"));
    }
    renderScope(selected);
    section.append(picker,options);
    return section;
  }
  function rows(key,columns) {
    if(!Array.isArray(action[key])) action[key]=[];
    const section=make("div",{className:"office-task-wide office-task-rows"});
    const list=make("div",{});
    const counter=make("h4");
    const render=()=>{
      counter.textContent=({students:"学生名单",counselors:"辅导员名单",files:"附件归属",rows:"逐项设置"})[key]+" · "+action[key].length+" 项";
      list.replaceChildren(...action[key].map((row,index)=>{
        const fields=make("div",{className:"office-task-fields office-task-row"});
        for(const [key,title,items] of columns) fields.append(key==="filename" ? make("div",{className:"office-task-filename office-task-wide",text:row[key]||"请先选择附件"}) : items ? selectField(key,title,items(),row) : input(title,row[key],v=>row[key]=v));
        const remove=make("button",{type:"button",className:"office-task-remove",text:"移除","aria-label":"移除第 "+(index+1)+" 行"});
        remove.onclick=()=>{action[key].splice(index,1);changed();render();};
        const heading=make("div",{className:"office-task-row-heading"},make("span",{text:"第 "+(index+1)+" 项"}),remove);
        return make("div",{className:"office-task-entry"},heading,fields);
      }));
      if(!action[key].length)list.append(make("p",{className:"office-task-empty",text:key==="files"?"选择附件后，在这里指定保存位置。":"暂无名单，点击下方添加，或在聊天中上传名单文件。"}));
    };
    const add=make("button",{type:"button",className:"btn secondary",text:"添加一行"});
    add.onclick=()=>{action[key].push({});changed();render();};
    render();section.append(counter,list,add);return section;
  }
  function render() {
    body.replaceChildren();
    const type=action.type;
    title.textContent=OFFICE_CARD_LABELS[type]||"选择操作";
    host.dataset.action=type;
    if(["send_notifications","delete_students","advance_students","reset_passwords","list_students"].includes(type)) body.append(scope());
    if(type==="send_notifications") body.append(input("通知标题",action.title,v=>action.title=v,"text",true),input("通知正文",action.content,v=>action.content=v,"textarea",true));
    if(["reset_password","set_monitor","list_submissions"].includes(type)) body.append(selectField("student","学生",students(),action,type==="list_submissions"?"全部可管理学生":"请选择学生"));
    if(type==="set_monitor") body.append(selectField("classId","班级",classes()),choice("处理方式",action.remove?"remove":"set",[["set","设置班级管理员"],["remove","取消班级管理员"]],v=>action.remove=v==="remove"));
    if(type==="set_deadline") {
      body.append(selectField("materialId","材料",catalog.materials.map(m=>[m.id,m.name])));
      const audience=action.audience || { ...(action.classId?{classId:action.classId}:action.majorId?{majorId:action.majorId}:action.gradeId?{gradeId:action.gradeId}:action.all?{all:true}:{}) };
      delete action.classId;delete action.majorId;delete action.gradeId;delete action.all;action.audience=audience;
      body.append(scope(),choice("处理方式",action.clearDeadline?"clear":"set",[["set","设置截止时间"],["clear","清除截止时间"]],v=>{action.clearDeadline=v==="clear";render();}));
      if(!action.clearDeadline) body.append(input("截止日期与时间",(action.deadline||"").replace(" ","T"),v=>action.deadline=v.replace("T"," "),"datetime-local"));
    }
    if(type==="register_students") body.append(selectField("classId","分配班级",classes()),rows("students",[["name","姓名"],["studentNo","学号"]]));
    if(type==="review_materials") {
      if(action.rows?.length) body.append(rows("rows",[["student","学生",students],["materialName","材料",materials]])); else body.append(scope(),selectField("materialName","材料",materials(),action,"全部待审材料"));
      body.append(selectField("status","审阅结果",[["已通过","通过"],["退回修改","退回修改"]]),input("修改说明（退回时必填）",action.note,v=>action.note=v,"textarea",true));
    }
    if(type==="update_students") {
      const columns=[["major","专业名称"],["grade","年级信息"],["phone","联系电话"],["appliedAt","申请日期"],["stageSlug","培养阶段",stages],["materialName","材料",materials],["status","材料状态",()=>[["未交","未交"],["已交","已交"],["已通过","已通过"]]]];
      if(action.rows?.length) body.append(rows("rows",[["student","学生",students],...columns]));
      else {
        body.append(scope());action.changes ||= {};
        const keys=Object.keys(action.changes);
        const selected=make("div",{className:"office-task-fields office-task-wide"});
        const paint=()=>{
          selected.replaceChildren(...Object.keys(action.changes).map(k=>{
            const col=columns.find(c=>c[0]===k);if(!col)return make("span");
            return col[2]?selectField(k,col[1],col[2](),action.changes):input(col[1],action.changes[k],v=>action.changes[k]=v,k==="appliedAt"?"date":"text");
          }));
        };
        body.append(choice("添加要修改的字段","",columns.map(([k,t])=>[k,t]),v=>{if(v)action.changes[v]??="";paint();},"选择字段"),selected);paint();
        if(!keys.length) selected.append(make("p",{text:"仅更新你添加的字段，其他资料保持原值。",className:"office-task-hint"}));
      }
    }
    if(["upload_forms","upload_student_files"].includes(type)) {
      const picker=make("input",{type:"file",multiple:"",accept:".docx,.pdf,.jpg,.jpeg,.png,.webp,.xlsx,.xls,.doc"});
      picker.onchange=()=>{
        attachments=Array.from(picker.files||[]);
        const old=action.files||[];
        action.files=attachments.map(f=>old.find(r=>r.filename===f.name)||{filename:f.name,title:f.name.replace(/\.[^.]+$/,""),stageSlug:"",student:"",materialName:""});
        changed();render();
      };
      body.append(label("选择要上传的文件（最多 10 份）",picker,true),rows("files",type==="upload_forms"?[["filename","附件文件名"],["title","资料名称"],["stageSlug","所属阶段",stages]]:[["filename","附件文件名"],["student","归属学生",students],["materialName","材料类别",materials]]));
    }
    if(["create_grade","create_major","create_class","register_counselors","create_invites","list_counselors"].includes(type)) {
      const key=type==="create_grade"?"collegeId":type==="create_class"?"majorId":"gradeId";
      body.append(selectField(key,{collegeId:"学院",majorId:"专业",gradeId:"年级"}[key],key==="collegeId"?catalog.colleges.map(c=>[c.id,c.name]):key==="majorId"?majors():grades()));
    }
    if(type.startsWith("create_") && type!=="create_invites") body.append(input("名称",action.name,v=>action.name=v));
    if(type==="create_invites") body.append(input("邀请码数量",action.count,v=>action.count=Number(v),"number"));
    if(type==="register_counselors") body.append(rows("counselors",[["name","姓名"],["username","用户名"]]));
    if(type==="delete_counselors") body.append(rows("counselors",[["username","辅导员用户名"]]));
  }
  const typePicker=choice("要执行的操作",action.type,Object.entries(catalog.actions),value=>{action={type:value};render();},"选择操作",true);
  const submit=make("button",{type:"button",className:"btn",text:"生成执行预览"});
  submit.onclick=async()=>{
    if(sending || cancelled)return;
    if(!action.type) {feedback.textContent="请先选择要执行的操作。";feedback.classList.add("has-error");return;}
    const version=revision;
    sending=true;submit.disabled=true;submit.textContent="正在校验…";feedback.textContent="正在校验范围与内容…";
    try {
      const payload=structuredClone(action);
      if(payload.type==="set_deadline") {Object.assign(payload,payload.audience);delete payload.audience;}
      const result=await post("/api/office/prepare",{action:payload,files:attachments.map(f=>({name:f.name}))});
      if(!alive() || version!==revision)return;
      if(result.validationErrors) {feedback.textContent=result.validationErrors.join("\n");feedback.classList.add("has-error");return;}
      feedback.classList.remove("has-error");feedback.textContent="";
      preview.replaceChildren(make("h4",{text:result.plan?"执行预览":"查询结果"}),make("p",{className:"office-task-preview",text:result.plan?.preview||result.answer}));
      if(result.plan) {
        sync("prepared");
        onPlan(preview,result.plan,attachments.slice(),locked=>{
          host.querySelectorAll("input,select,textarea,button").forEach(control=>control.disabled=locked||cancelled);
        },state=>sync(state));
      }
    } catch(error) {if(alive() && version===revision)feedback.textContent=onError(error);}
    finally {sending=false;submit.disabled=cancelled;submit.textContent="生成执行预览";}
  };
  const switcher=make("details",{className:"office-task-switch"},make("summary",{text:"更换操作"}),typePicker);
  if(!action.type)switcher.open=true;
  host.append(make("header",{className:"office-task-heading"},title,status),switcher,body,
    make("div",{className:"office-task-footer"},make("p",{className:"office-task-hint",text:"核对范围与内容后生成预览，确认才会执行。"}),submit),feedback,preview);
  render();sync("editing");return host;
}
