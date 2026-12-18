export async function hierarchyWorkspace(shell, ui) {
  const { make, pageHead, api, post, field, select, button, actionDialog, feedback, busy } = ui;
  const title = () => pageHead("STAFF / ORG", "管理体系", "按姓名或学号查找学生，管理班级管理员、培养进度和本阶段材料。");
  const search = field("搜索姓名或学号", "hierarchySearch", "search", false, "");
  const searchInput = search.querySelector("input");
  searchInput.placeholder = "输入姓名或学号，可跨专业和班级查找";
  const messages = make("div", { className: "hierarchy-feedback", role: "status" });
  const resultCount = make("p", { className: "hierarchy-result-count", role: "status" });
  const tree = make("div", { className: "hierarchy" });
  let data = await api("/api/admin/hierarchy");
  const selectedKeys = () => new Set([...tree.querySelectorAll("details[open][data-key]")].map(node => node.dataset.key));
  async function refresh() {
    const open = selectedKeys(), scroll = window.scrollY;
    data = await api("/api/admin/hierarchy");
    paint(open);
    requestAnimationFrame(() => window.scrollTo(0, scroll));
  }
  async function change(container, title, description, task) {
    if (!await actionDialog(title, description)) return;
    const release = busy(container);
    try { await task(); await refresh(); feedback(messages, title + "已完成", "success"); }
    catch (error) { feedback(messages, error.message); }
    finally { release(); }
  }
  function branch(kind, id, summary, open) {
    return make("details", { className: "hierarchy-" + kind, "data-key": kind + "-" + id, open: open ? "" : null }, summary);
  }
  function studentRow(student, cls) {
    const row = make("li", { className: "hierarchy-member" + (student.is_monitor ? " is-monitor" : "") + (student.is_archived ? " is-archived" : ""), "data-student-id": student.id });
    const missing = make("p", { className: "hierarchy-missing " + (student.missing_material_count ? "has-missing" : "") });
    if (student.missing_material_count) missing.append(
      make("span", { className: "hierarchy-status-count", text: "未交 / 待重交 " + student.missing_material_count + " 项" }),
      make("span", { className: "hierarchy-report-count", text: "其中汇报 / 报告 " + student.missing_report_count + " 项" }));
    else missing.append(make("span", { className: "hierarchy-status-count complete", text: student.required_material_count ? "本阶段必交材料已交齐" : "本阶段未配置必交材料" }));
    const identity = make("div", { className: "hierarchy-member-identity" },
      make("div", { className: "hierarchy-member-name-line" }, make("strong", { className: "hierarchy-student-name", text: student.name }),
        make("span", { className: "badge " + (student.is_monitor ? "monitor" : student.is_archived ? "done" : "developing"), text: student.is_monitor ? "班级管理员" : student.is_archived ? "已归档党员" : "发展中" })),
      make("p", { className: "hierarchy-member-meta" },
        make("span", { className: "hierarchy-student-number", text: student.student_no }),
        make("span", { text: student.stage_name || "阶段未设置" }),
        make("span", { text: student.node_name || "节点未设置" })), missing);
    const controls = make("div", { className: "hierarchy-member-controls" });
    const monitor = button(student.is_monitor ? "取消班级管理员" : "设为班级管理员", () => change(controls,
      student.is_monitor ? "取消班级管理员" : "设置班级管理员",
      (student.is_monitor ? "取消 " : "将 ") + student.name + " / " + student.student_no + (student.is_monitor ? " 的班级管理员身份？" : " 设为「" + cls.name + "」班级管理员？原管理员会被替换。"),
      () => post("/api/admin/classes/monitor", { classId: cls.id, studentId: student.is_monitor ? null : student.id })), "secondary");
    controls.append(monitor);
    const stages = data.stages || [], nodes = data.nodes || [];
    const stageField = select("培养阶段", "stageSlug", stages.map(s => [s.slug, s.name]), student.current_stage_slug);
    const nodeField = select("培养节点", "nodeSlug", [], student.current_node_slug);
    const stageInput = stageField.querySelector("select"), nodeInput = nodeField.querySelector("select");
    function fillNodes() {
      const choices = nodes.filter(n => n.stage_slug === stageInput.value);
      nodeInput.replaceChildren(...choices.map(n => make("option", { value: n.slug, text: n.name })));
      nodeInput.disabled = choices.length === 0;
    }
    fillNodes(); nodeInput.value = student.current_node_slug;
    stageInput.addEventListener("change", fillNodes);
    const form = make("form", { className: "form-grid hierarchy-progress" }, stageField, nodeField,
      make("div", { className: "upload-actions hierarchy-progress-actions" }, make("button", { className: "btn", type: "submit", text: "保存培养节点" }),
      button("推进下一阶段", () => change(form, "推进下一阶段", "将 " + student.name + " / " + student.student_no + " 推进到下一培养阶段？" + (student.missing_material_count ? "当前仍有 " + student.missing_material_count + " 项未交或待重交材料，请核对后再确认。" : ""),
        () => post("/api/admin/students/bulk-advance", { studentIds: [student.id] })), "secondary")));
    if (student.is_archived) for (const input of form.querySelectorAll("button,select")) input.disabled = true;
    form.addEventListener("submit", event => {
      event.preventDefault();
      const node = nodes.find(n => n.slug === nodeInput.value);
      if (!node) return feedback(messages, "请选择有效培养节点");
      change(form, "更新培养节点", "将 " + student.name + " / " + student.student_no + " 的培养节点设为「" + node.name + "」？",
        () => post("/api/admin/students/" + student.id, { nodeSlug: node.slug }));
    });
    const progress = branch("action", "progress-" + student.id, make("summary", { text: "培养进度" }));
    progress.append(form);
    const materialList = make("div", { className: "hierarchy-materials" });
    const materialDetails = branch("action", "materials-" + student.id, make("summary", { text: "查看材料 / 未交报告" }));
    let loaded = false;
    async function loadMaterials() {
      materialList.replaceChildren(make("p", { className: "small muted", text: "正在查询本阶段材料…" }));
      try {
        const result = await api("/api/admin/students/" + student.id + "/materials");
        const list = make("ul", { className: "hierarchy-material-list" }, ...result.materials.map(item => make("li", {},
          make("span", {}, make("strong", { text: item.name }), item.is_report ? make("span", { className: "small muted", text: " · 汇报 / 报告" }) : null),
          make("span", { className: "badge material-state " + (item.missing ? "missing" : item.status === "已通过" ? "done" : "submitted"), text: item.status }))));
        materialList.replaceChildren(make("p", { className: "small muted", text: "仅显示当前培养阶段；未交或退回修改的必交材料计入欠交，不包含未来阶段。" }),
          result.materials.length ? list : make("p", { text: "当前阶段未配置材料。" }));
        loaded = true;
      } catch (error) { loaded = false; materialList.replaceChildren(make("p", { className: "form-feedback", text: error.message })); }
    }
    materialDetails.addEventListener("toggle", () => { if (materialDetails.open && !loaded) loadMaterials(); });
    materialDetails.append(materialList);
    const panels = make("div", { className: "hierarchy-member-panels" }, progress, materialDetails);
    row.append(identity, controls, panels);
    return row;
  }
  function paint(open = null) {
    const query = searchInput.value.trim().toLocaleLowerCase();
    const matching = s => !query || [s.name, s.student_no].some(value => String(value).toLocaleLowerCase().includes(query));
    const count = data.grades.reduce((sum,g) => sum + g.majors.reduce((n,m) => n + m.classes.reduce((v,c) => v + c.students.filter(matching).length,0),0),0);
    resultCount.textContent = query ? "找到 " + count + " 名学生" : "管理范围内共 " + count + " 名学生";
    const result = [];
    for (const grade of data.grades) {
      const total = grade.majors.reduce((sum, m) => sum + m.classes.reduce((n, c) => n + c.students.filter(matching).length, 0), 0);
      if (query && !total) continue;
      const gradeNode = branch("grade", grade.id, make("summary", {}, make("strong", { text: grade.name }),
        make("span", { className: "small muted", text: [grade.college_name, total + " 名学生"].filter(Boolean).join(" · ") })), query || open === null || open.has("grade-" + grade.id));
      for (const major of grade.majors) {
        const total = major.classes.reduce((sum, c) => sum + c.students.filter(matching).length, 0);
        if (query && !total) continue;
        const majorNode = branch("major", major.id, make("summary", {}, make("span", { className: "hierarchy-major-name", text: major.name }), make("span", { className: "small muted", text: total + " 人" })), query || open?.has("major-" + major.id));
        for (const cls of major.classes) {
          const students = cls.students.filter(matching);
          if (query && !students.length) continue;
          const classNode = branch("class", cls.id, make("summary", {}, make("span", { className: "hierarchy-class-name", text: cls.name }),
            make("span", { className: "small muted", text: students.length + " 人 · " + (cls.monitor ? "班级管理员：" + cls.monitor.name : "未设班级管理员") })), query || open?.has("class-" + cls.id));
          const list = make("ul", { className: "hierarchy-students" }, ...students.map(s => studentRow(s, cls)));
          if (!students.length) list.append(make("li", { className: "small muted", text: "暂无学生" }));
          classNode.append(list); majorNode.append(classNode);
        }
        gradeNode.append(majorNode);
      }
      result.push(gradeNode);
    }
    tree.replaceChildren(...(result.length ? result : [make("p", { className: "empty-state", text: query ? "未找到匹配的学生，请核对姓名或学号。" : "暂无可管理的年级。" })]));
    for (const node of tree.querySelectorAll("details[data-key]")) if (open?.has(node.dataset.key)) node.open = true;
  }
  searchInput.addEventListener("input", () => paint(selectedKeys()));
  paint();
  shell.replaceChildren(title(), make("div", { className: "hierarchy-search" }, search, resultCount), messages, tree);
}
