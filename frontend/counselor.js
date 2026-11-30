export async function counselorWorkspace(shell, data, ui) {
  const { make, panel, pageHead, api, post, field, select, button, feedback, busy, actionDialog, openMentor, showStudent, greeting, title } = ui;
  const selected = new Set();
  const detail = make("div", { className: "counselor-student-detail" });
  const summary = make("p", { className: "small muted" });
  const major = select("专业", "major", [], "");
  const cls = select("班级", "class", [], "");
  const student = select("学生（姓名 / 学号）", "student", [], "");
  const majorInput = major.querySelector("select"), classInput = cls.querySelector("select"), studentInput = student.querySelector("select");
  const batchList = make("div", { className: "counselor-batch-list" });
  const batchLabel = make("summary", { text: "批量处理学生" });
  const batch = make("details", { className: "counselor-tool" }, batchLabel, batchList);
  const tools = panel(make("div", { className: "panel-head" }, make("h2", { text: "常用工具" })),
    make("p", { className: "small muted", text: "展开使用；提交后保留当前页面与选择。" }));
  tools.classList.add("counselor-tools");
  const options = (input, rows, empty) => {
    const value = input.value;
    input.replaceChildren(make("option", { value: "", text: empty }), ...rows.map(([id, text]) => make("option", { value: id, text })));
    input.disabled = false;
    if ([...input.options].some(option => option.value === value)) input.value = value;
  };
  const className = item => data.classes.find(c => c.id === item.class_id)?.name || "未分班";
  const majorId = item => data.classes.find(c => c.id === item.class_id)?.major_id;
  const classChoices = () => data.classes.map(c => [c.id, (data.majors.find(m => m.id === c.major_id)?.name || "") + " · " + c.name]);
  let visible = [];
  function updateChoices() {
    options(majorInput, data.majors.map(m => [m.id, m.name]), "全部专业");
    options(classInput, data.classes.filter(c => !majorInput.value || c.major_id === Number(majorInput.value)).map(c => [c.id, c.name]), "全部班级");
    visible = data.students.filter(s => (!majorInput.value || majorId(s) === Number(majorInput.value)) && (!classInput.value || s.class_id === Number(classInput.value)));
    options(studentInput, visible.map(s => [s.id, s.name + " / " + s.student_no + " / " + className(s)]), visible.length ? "请选择学生查看档案" : "当前范围暂无学生");
    summary.textContent = "共 " + data.students.length + " 名学生，当前范围 " + visible.length + " 名。";
    const valid = new Set(data.students.map(s => s.id));
    for (const id of selected) if (!valid.has(id)) selected.delete(id);
    batchList.replaceChildren(...visible.map(s => make("label", { className: "counselor-batch-item" }, make("input", { type: "checkbox", checked: selected.has(s.id) ? "" : null, onchange: event => {
      if (event.target.checked) selected.add(s.id); else selected.delete(s.id);
      batchLabel.textContent = "批量处理学生 · 已选 " + selected.size + " 人";
    } }), s.name + " / " + s.student_no)));
    batchLabel.textContent = "批量处理学生 · 已选 " + selected.size + " 人";
  }
  function showSelected() {
    const item = data.students.find(s => s.id === Number(studentInput.value));
    detail.replaceChildren();
    if (!item) return;
    const actions = make("div", { className: "student-row-actions" },
      button("设为学生管理员", async () => {
        if (!item.class_id) return feedback(actions, "请先设置学生班级");
        if (!await actionDialog("设置学生管理员", "将 " + item.name + " 设为本班学生管理员？")) return;
        await run(actions, async () => { await post("/api/admin/classes/monitor", { classId: item.class_id, studentId: item.id }); await refresh(); }, "已设置学生管理员");
      }, "secondary"),
      button("取消学生管理员", async () => {
        const ownClass = data.classes.find(c => c.id === item.class_id);
        if (ownClass?.monitor_user_id !== item.id) return feedback(actions, "该学生不是本班学生管理员");
        if (!await actionDialog("取消学生管理员", "取消 " + item.name + " 的学生管理员身份？")) return;
        await run(actions, async () => { await post("/api/admin/classes/monitor", { classId: item.class_id, studentId: null }); await refresh(); }, "已取消学生管理员");
      }, "secondary"));
    const host = make("div");
    detail.append(actions, host);
    showStudent(item, data, host, () => { studentInput.value = ""; detail.replaceChildren(); }, refresh);
  }
  async function refresh() {
    // 只读回最新业务数据，更新选择器，不重建表单、标题或当前档案。
    const current = data.students.find(s => s.id === Number(studentInput.value));
    const previousNode = current?.current_node_slug;
    const latest = await api("/api/admin/dashboard");
    const oldStudents = new Map(data.students.map(s => [s.id, s]));
    latest.students = latest.students.map(s => Object.assign(oldStudents.get(s.id) || {}, s));
    Object.assign(data, latest);
    updateChoices();
    if (current && previousNode !== current.current_node_slug) {
      const nodeSelect = detail.querySelector('select[name="nodeSlug"]');
      if (nodeSelect) nodeSelect.value = current.current_node_slug;
      const materialSelect = detail.querySelector('select[name="materialId"]');
      if (materialSelect) options(materialSelect, data.materials.filter(m => m.stage_slug === current.current_stage_slug).map(m => [m.id, m.name]), "请选择材料");
    }
    options(addForm.elements.classId, classChoices(), "请选择班级");
    options(classForm.elements.majorId, data.majors.map(m => [m.id, m.name]), "请选择专业");
    options(notifyForm.elements.target, targets(), "请选择收件范围");
  }
  async function run(container, task, message) {
    const release = busy(container);
    try { await task(); feedback(container, message, "success"); }
    catch (error) { feedback(container, error.message); }
    finally { release(); }
  }
  function tool(label, form) {
    tools.append(make("details", { className: "counselor-tool" }, make("summary", { text: label }), make("div", { className: "counselor-tool-content" }, form)));
  }
  const targets = () => [...data.majors.map(m => ["major:" + m.id, "专业 · " + m.name]), ...data.classes.map(c => ["class:" + c.id, "班级 · " + c.name])];
  const notifyForm = make("form", { className: "form-grid" }, field("通知标题", "title"),
    make("label", { className: "field wide" }, "通知内容", make("textarea", { name: "content", rows: 3, required: "" })),
    select("收件范围", "target", targets()), make("button", { className: "btn", text: "发送通知", type: "submit" }));
  notifyForm.addEventListener("submit", event => {
    event.preventDefault(); run(notifyForm, async () => {
      const values = Object.fromEntries(new FormData(notifyForm));
      const [type, id] = values.target.split(":");
      if (!id) throw new Error("请选择收件范围");
      await post("/api/admin/notifications", { title: values.title, content: values.content, audience: type === "class" ? { classId: Number(id) } : { majorId: Number(id) } });
    }, "通知已发送");
  });
  const deadlineForm = make("form", { className: "inline-form" }, select("材料", "materialId", data.materials.map(m => [m.id, m.name])),
    field("截止日期", "deadlineDate", "date", true), field("时间（北京时间）", "deadlineTime", "text", true, "23:59"), make("button", { type: "submit", className: "btn", text: "保存截止时间" }));
  deadlineForm.elements.deadlineDate.addEventListener("click", () => { try { deadlineForm.elements.deadlineDate.showPicker?.(); } catch {} });
  deadlineForm.elements.deadlineTime.placeholder = "例如 18:30";
  deadlineForm.elements.deadlineTime.pattern = "([01][0-9]|2[0-3]):[0-5][0-9]";
  deadlineForm.elements.deadlineTime.maxLength = 5;
  deadlineForm.elements.deadlineTime.title = "请输入24小时制时间，例如18:30";
  deadlineForm.addEventListener("submit", event => { event.preventDefault(); run(deadlineForm, () => {
    const values = Object.fromEntries(new FormData(deadlineForm));
    return post("/api/admin/materials/deadline", { materialId: values.materialId, deadline: values.deadlineDate + " " + values.deadlineTime });
  }, "截止时间已保存"); });
  const addForm = make("form", { className: "inline-form" }, field("姓名", "name"), field("学号", "studentNo"), select("班级", "classId", classChoices()),
    make("button", { type: "submit", className: "btn", text: "添加学生" }));
  addForm.addEventListener("submit", event => { event.preventDefault(); run(addForm, async () => {
    await post("/api/admin/students", Object.fromEntries(new FormData(addForm))); await refresh();
    addForm.elements.name.value = ""; addForm.elements.studentNo.value = "";
  }, "学生已添加，初始密码为 cauc+学号"); });
  const classForm = make("form", { className: "inline-form" }, select("所属专业", "majorId", data.majors.map(m => [m.id, m.name])), field("班级名称", "name"),
    make("button", { type: "submit", className: "btn", text: "添加班级" }));
  classForm.addEventListener("submit", event => { event.preventDefault(); run(classForm, async () => {
    await post("/api/admin/classes", Object.fromEntries(new FormData(classForm))); await refresh(); classForm.elements.name.value = "";
  }, "班级已添加"); });
  tool("发送通知", notifyForm); tool("设置截止时间", deadlineForm); tool("添加学生", addForm); tool("班级设置", classForm);
  tools.append(button("打开办公助理", openMentor, "secondary"));
  const batchActions = make("div", { className: "bulk-tools" });
  async function batchAction(action) {
    const ids = [...selected];
    if (!ids.length || ids.length > 20) return feedback(batchActions, "请选择 1 至 20 名学生");
    const names = data.students.filter(s => selected.has(s.id)).map(s => s.name + " / " + s.student_no).join("、");
    if (!await actionDialog(action === "delete" ? "批量移入回收站" : "批量推进下一阶段", names)) return;
    await run(batchActions, async () => {
      await post("/api/admin/students/bulk-" + action, { studentIds: ids }); await refresh();
      if (action === "delete" && !studentInput.value) detail.replaceChildren();
    }, "所选学生已处理");
  }
  batchActions.append(button("选择当前范围", () => { for (const s of visible) selected.add(s.id); updateChoices(); }, "secondary"),
    button("清空选择", () => { selected.clear(); updateChoices(); }, "secondary"),
    button("推进下一阶段", () => batchAction("advance")), button("移入回收站", () => batchAction("delete"), "secondary danger"));
  batch.append(batchActions);
  majorInput.addEventListener("change", () => { classInput.value = ""; studentInput.value = ""; updateChoices(); detail.replaceChildren(); });
  classInput.addEventListener("change", () => { studentInput.value = ""; updateChoices(); detail.replaceChildren(); });
  studentInput.addEventListener("change", showSelected);
  updateChoices();
  const records = panel(make("div", { className: "panel-head" }, make("h2", { text: "学生档案" })), summary,
    make("div", { className: "form-grid counselor-filters" }, major, cls, student), batch, detail);
  records.classList.add("counselor-records");
  shell.replaceChildren(pageHead("COUNSELOR", title, "管理本年级学生档案与培养进度。", greeting()), tools, records);
}
