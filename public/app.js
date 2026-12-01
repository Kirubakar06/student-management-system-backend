(() => {
  const tokenKey = "campusdesk.token";
  const state = { token: sessionStorage.getItem(tokenKey), user: null, students: [], users: [], departments: [], attendance: [], lowAttendance: [], timetable: [], leaves: [], view: "overview", authMode: "login", toastTimer: null, pendingStudentPhoto: null };
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];

  const authScreen = $("#authScreen");
  const appShell = $("#appShell");
  const authForm = $("#authForm");
  const authError = $("#authError");
  const studentDialog = $("#studentDialog");
  const passwordDialog = $("#passwordDialog");

  async function api(path, options = {}) {
    const headers = new Headers(options.headers || {});
    if (state.token) headers.set("Authorization", `Bearer ${state.token}`);
    if (options.body !== undefined) headers.set("Content-Type", "application/json");
    const response = await fetch(path, {
      ...options,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
    const payload = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) throw new Error(payload?.message || `Request failed (${response.status})`);
    return payload;
  }

  async function loadStudentPhoto(studentId, image) {
    image.dataset.studentId = String(studentId);
    const oldUrl = image.dataset.objectUrl;
    if (oldUrl) URL.revokeObjectURL(oldUrl);
    image.removeAttribute("src");
    image.classList.add("hidden");
    try {
      const response = await fetch(`/students/${studentId}/photo`, { headers: { Authorization: `Bearer ${state.token}` } });
      if (!response.ok) return;
      if (image.dataset.studentId !== String(studentId) || (image.id === "studentPhotoPreview" && state.pendingStudentPhoto)) return;
      const url = URL.createObjectURL(await response.blob());
      image.dataset.objectUrl = url;
      image.src = url;
      image.classList.remove("hidden");
    } catch { /* Keep the photo preview empty if it cannot be loaded. */ }
  }

  function toast(message, isError = false) {
    const node = $("#toast");
    node.textContent = message;
    node.classList.toggle("error", isError);
    node.classList.add("show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => node.classList.remove("show"), 3200);
  }

  function setAuthMode(mode) {
    state.authMode = mode;
    const isRegister = mode === "register";
    $("#loginTab").classList.toggle("active", !isRegister);
    $("#registerTab").classList.toggle("active", isRegister);
    $("#loginTab").setAttribute("aria-selected", String(!isRegister));
    $("#registerTab").setAttribute("aria-selected", String(isRegister));
    $("#nameField").classList.toggle("hidden", !isRegister);
    $("#authName").required = isRegister;
    $("#authPassword").autocomplete = isRegister ? "new-password" : "current-password";
    $("#authEyebrow").textContent = isRegister ? "JOIN YOUR WORKSPACE" : "WELCOME BACK";
    $("#authTitle").textContent = isRegister ? "Create your account" : "Sign in to your workspace";
    $("#authDescription").textContent = isRegister ? "Create an account to access your student workspace." : "Use your account to continue to the student dashboard.";
    $("#authSubmit").innerHTML = isRegister ? 'Create account <span aria-hidden="true">→</span>' : 'Sign in <span aria-hidden="true">→</span>';
    authError.classList.add("hidden");
  }

  function showAuth() {
    state.user = null;
    authScreen.classList.remove("hidden");
    appShell.classList.add("hidden");
    authForm.reset();
    setAuthMode("login");
  }

  function showApp(user) {
    state.user = user;
    authScreen.classList.add("hidden");
    appShell.classList.remove("hidden");
    const firstName = user.name.trim().split(/\s+/)[0] || "there";
    $("#userName").textContent = user.name;
    $("#userRole").textContent = user.role;
    $("#userAvatar").textContent = user.name.trim().slice(0, 1).toUpperCase();
    $("#welcomeName").textContent = firstName;
    $$(".admin-only").forEach(element => element.classList.toggle("hidden", user.role !== "admin"));
    $("#usersNav").classList.toggle("hidden", user.role !== "admin");
    if (user.role !== "admin" && state.view === "users") state.view = "overview";
    setView(state.view);
    loadDepartments().then(() => {
      loadStudents();
      loadAttendance();
      loadAttendanceSummary();
      loadNotifications();
      if (user.role === "admin") loadUsers();
    });
  }

  function setView(view) {
    if (["users", "audit"].includes(view) && state.user?.role !== "admin") view = "overview";
    state.view = view;
    $$(".view").forEach(element => element.classList.toggle("hidden", element.id !== `${view}View`));
    $$(".nav-link").forEach(element => element.classList.toggle("active", element.dataset.view === view));
    const labels = { overview: "Dashboard", students: "Students", teachers: "Teachers", courses: "Courses", attendance: "Attendance", fees: "Fees", exams: "Exams & Results", timetable: "Timetable", leave: "Staff leave", reports: "Reports", notifications: "Notifications", settings: "Settings", departments: "Departments", users: "User access", audit: "Audit log" };
    $("#pageCrumb").textContent = labels[view] || "Overview";
    if (view === "timetable") loadTimetable();
    if (view === "leave") loadLeaves();
    if (view === "reports") loadLowAttendance();
    if (view === "audit") loadAudit();
    if (view === "teachers") loadTeachers();
    if (view === "courses") loadCourses();
    if (view === "fees") loadFees();
    if (view === "exams") loadExamsAndResults();
    if (view === "notifications") loadNotifications();
    if (view === "settings") loadSettings();
  }

  async function loadDepartments() {
    try {
      const suffix = state.user?.role === "admin" ? "?includeInactive=true" : "";
      const result = await api(`/departments${suffix}`);
      state.departments = result.data || [];
      renderDepartments();
      populateDepartmentFilters();
      populateSelect($("#timetableDepartment"), "All departments", state.departments.filter(item => item.isActive));
      populateSelect($("#reportDepartment"), "All departments", state.departments.filter(item => item.isActive));
      populateSelect($("#timetableFormDepartment"), "Choose department", state.departments.filter(item => item.isActive));
    } catch (error) {
      toast(error.message, true);
    }
  }

  function setOptions(select, items, placeholder) {
    select.replaceChildren();
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = placeholder;
    select.append(empty);
    items.forEach(item => {
      const option = document.createElement("option");
      option.value = String(item.id);
      option.textContent = item.name;
      select.append(option);
    });
  }

  async function loadSectionOptions(departmentSelect, sectionSelect) {
    const departmentId = departmentSelect.value;
    sectionSelect.dataset.departmentId = departmentId;
    setOptions(sectionSelect, [], departmentId ? "No sections" : "Choose department first");
    sectionSelect.disabled = !departmentId;
    if (!departmentId) return;
    try {
      const result = await api(`/departments/${departmentId}/sections`);
      setOptions(sectionSelect, result.data || [], "Choose section");
    } catch (error) { toast(error.message, true); }
  }

  function csvCell(value) {
    let text = value === null || value === undefined ? "" : String(value);
    if (/^[=+@\-\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  }

  function downloadCSV(filename, columns, rows) {
    const csv = [columns.map(([, title]) => csvCell(title)).join(","), ...rows.map(row => columns.map(([key]) => csvCell(row[key])).join(","))].join("\r\n");
    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  function parseCSV(text) {
    const rows = [];
    let row = [], cell = "", quoted = false;
    for (let index = 0; index < text.length; index++) {
      const char = text[index];
      if (quoted && char === '"' && text[index + 1] === '"') { cell += '"'; index++; }
      else if (char === '"') quoted = !quoted;
      else if (char === "," && !quoted) { row.push(cell); cell = ""; }
      else if ((char === "\n" || char === "\r") && !quoted) {
        if (char === "\r" && text[index + 1] === "\n") index++;
        row.push(cell); cell = "";
        if (row.some(value => value.trim())) rows.push(row);
        row = [];
      } else cell += char;
    }
    row.push(cell);
    if (row.some(value => value.trim())) rows.push(row);
    if (!rows.length) return [];
    const headers = rows.shift().map(value => value.replace(/^\uFEFF/, "").trim().toLowerCase().replace(/[^a-z0-9]/g, ""));
    return rows.map(values => Object.fromEntries(headers.map((header, index) => [header, (values[index] || "").trim()])));
  }

  function populateSelect(select, placeholder, departments, selected = "") {
    const current = selected || select.value;
    select.replaceChildren();
    const first = document.createElement("option");
    first.value = "";
    first.textContent = placeholder;
    select.append(first);
    departments.forEach(department => {
      const option = document.createElement("option");
      option.value = String(department.id);
      option.textContent = `${department.code} · ${department.name}`;
      select.append(option);
    });
    if ([...select.options].some(option => option.value === current)) select.value = current;
  }

  function populateDepartmentFilters() {
    const activeDepartments = state.departments.filter(department => department.isActive);
    populateSelect($("#studentDepartmentFilter"), "All departments", activeDepartments);
    populateSelect($("#attendanceDepartmentFilter"), "All departments", activeDepartments);
    populateSelect($("#studentDepartment"), "Choose department", activeDepartments);
  }

  async function loadDepartmentSections(departmentId, selectedId = "") {
    const select = $("#studentSection");
    select.replaceChildren();
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = departmentId ? "No section / choose one" : "Choose department first";
    select.append(placeholder);
    select.disabled = !departmentId;
    if (!departmentId) return;
    try {
      const result = await api(`/departments/${departmentId}/sections`);
      for (const section of result.data || []) {
        const option = document.createElement("option");
        option.value = String(section.id);
        option.textContent = section.name;
        select.append(option);
      }
      if ([...select.options].some(option => option.value === String(selectedId))) select.value = String(selectedId);
    } catch (error) { toast(error.message, true); }
  }

  function renderDepartments() {
    const rows = $("#departmentRows");
    rows.replaceChildren();
    state.departments.forEach(department => {
      const row = document.createElement("tr");
      const titleCell = document.createElement("td");
      const title = document.createElement("div");
      title.className = "student-identity";
      const mark = document.createElement("span");
      mark.className = "mini-avatar";
      mark.textContent = department.code.slice(0, 2).toUpperCase();
      const details = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = department.name;
      const description = document.createElement("small");
      description.textContent = department.description || "College department";
      details.append(name, description);
      title.append(mark, details);
      titleCell.append(title);
      const codeCell = document.createElement("td");
      codeCell.className = "id-text";
      codeCell.textContent = department.code;
      const headCell = document.createElement("td");
      headCell.textContent = department.headName || "—";
      const countCell = document.createElement("td");
      countCell.textContent = String(department.activeStudentCount);
      const statusCell = document.createElement("td");
      const status = document.createElement("span");
      status.className = `status-pill ${department.isActive ? "status-active" : "status-inactive"}`;
      const dot = document.createElement("i");
      dot.className = "status-dot";
      status.append(dot, document.createTextNode(department.isActive ? "Active" : "Inactive"));
      statusCell.append(status);
      row.append(titleCell, codeCell, headCell, countCell, statusCell);
      if (state.user?.role === "admin") {
        const actions = document.createElement("td");
        const group = document.createElement("div");
        group.className = "row-actions";
        const edit = document.createElement("button");
        edit.className = "row-action";
        edit.type = "button";
        edit.title = "Edit department";
        edit.textContent = "✎";
        edit.addEventListener("click", () => openDepartmentDialog(department));
        group.append(edit);
        const sections = document.createElement("button");
        sections.className = "row-action";
        sections.type = "button";
        sections.title = "Manage department sections";
        sections.textContent = "Sections";
        sections.addEventListener("click", () => openSectionsDialog(department));
        group.append(sections);
        if (department.isActive) {
          const deactivate = document.createElement("button");
          deactivate.className = "row-action danger";
          deactivate.type = "button";
          deactivate.title = "Deactivate department";
          deactivate.textContent = "⌫";
          deactivate.addEventListener("click", () => deactivateDepartment(department));
          group.append(deactivate);
        }
        actions.append(group);
        row.append(actions);
      }
      rows.append(row);
    });
    $("#departmentResults").textContent = `${state.departments.length} ${state.departments.length === 1 ? "department" : "departments"}`;
    $("#departmentsEmpty").classList.toggle("hidden", state.departments.length !== 0);
  }

  function openDepartmentDialog(department = null) {
    $("#departmentForm").reset();
    $("#departmentFormError").classList.add("hidden");
    $("#departmentId").value = department ? String(department.id) : "";
    $("#departmentDialogTitle").textContent = department ? "Edit department" : "Add a department";
    $("#departmentCode").value = department?.code || "";
    $("#departmentName").value = department?.name || "";
    $("#departmentHead").value = department?.headName || "";
    $("#departmentDescription").value = department?.description || "";
    $("#departmentStatus").value = String(department?.isActive ?? true);
    $("#departmentDialog").showModal();
  }

  async function loadSectionsForManager(departmentId) {
    const list = $("#sectionsList");
    list.replaceChildren();
    const result = await api(`/departments/${departmentId}/sections`);
    if (!result.data?.length) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "No sections added yet.";
      list.append(note);
      return;
    }
    for (const section of result.data) {
      const item = document.createElement("div");
      item.className = "history-item";
      const name = document.createElement("strong");
      name.textContent = `Section ${section.name}`;
      item.append(name);
      list.append(item);
    }
  }

  async function openSectionsDialog(department) {
    $("#sectionsDepartmentId").value = String(department.id);
    $("#sectionsTitle").textContent = `${department.name} sections`;
    $("#sectionsFormError").classList.add("hidden");
    $("#newSectionName").value = "";
    try {
      await loadSectionsForManager(department.id);
      $("#sectionsDialog").showModal();
    } catch (error) { toast(error.message, true); }
  }

  async function deactivateDepartment(department) {
    if (!confirm(`Deactivate ${department.name}? Existing student records will remain.`)) return;
    try {
      await api(`/departments/${department.id}`, { method: "DELETE" });
      toast("Department deactivated");
      await loadDepartments();
    } catch (error) { toast(error.message, true); }
  }

  async function loadStudents() {
    try {
      const result = await api("/students");
      state.students = result.data || [];
      renderStudents();
    } catch (error) {
      toast(error.message, true);
    }
  }

  function renderStudents() {
    const query = $("#studentSearch").value.trim().toLowerCase();
    const departmentId = $("#studentDepartmentFilter").value;
    const filtered = state.students.filter(student =>
      `${student.name} ${student.admissionNo} ${student.rollNo || ""} ${student.course} ${student.transportMode || ""} ${student.departmentName} ${student.id}`.toLowerCase().includes(query) &&
      (!departmentId || String(student.departmentId) === departmentId)
    );
    const rows = $("#studentRows");
    rows.replaceChildren();
    filtered.forEach(student => {
      const row = document.createElement("tr");
      const nameCell = document.createElement("td");
      const identity = document.createElement("div");
      identity.className = "student-identity";
      const avatar = document.createElement("span");
      avatar.className = "mini-avatar";
      avatar.textContent = student.name.trim().slice(0, 1).toUpperCase();
      const nameWrap = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = student.name;
      const subtitle = document.createElement("small");
      subtitle.textContent = `${student.admissionNo || `Student #${student.id}`}${student.rollNo ? ` · Roll ${student.rollNo}` : ""}`;
      nameWrap.append(name, subtitle);
      identity.append(avatar, nameWrap);
      nameCell.append(identity);

      const departmentCell = document.createElement("td");
      const department = document.createElement("span");
      department.className = "course-chip department-chip";
      department.textContent = `${student.departmentCode || ""} · ${student.departmentName || "Unassigned"}`;
      if (student.sectionName) {
        const sectionLabel = document.createElement("small");
        sectionLabel.textContent = `Section ${student.sectionName}`;
        departmentCell.append(department, sectionLabel);
      } else departmentCell.append(department);
      const courseCell = document.createElement("td");
      courseCell.textContent = student.course;
      const studyCell = document.createElement("td");
      studyCell.textContent = student.yearOfStudy ? `Year ${student.yearOfStudy}${student.semester ? ` · Sem ${student.semester}` : ""}` : "—";
      const transportCell = document.createElement("td");
      transportCell.textContent = ({ hostel: "Hostel", day_scholar: "Day Scholar", college_bus: "College Bus" })[student.transportMode] || "—";
      const attendanceCell = document.createElement("td");
      attendanceCell.className = "attendance-percentage-cell";
      attendanceCell.textContent = student.attendancePercentage === null || student.attendancePercentage === undefined ? "No records" : `${student.attendancePercentage}%`;
      const statusCell = document.createElement("td");
      const status = document.createElement("span");
      status.className = `status-pill ${student.status === "active" ? "status-active" : "status-inactive"}`;
      status.textContent = student.status;
      statusCell.append(status);
      const historyCell = document.createElement("td");
      const historyButton = document.createElement("button");
      historyButton.className = "text-button";
      historyButton.type = "button";
      historyButton.textContent = "View history";
      historyButton.addEventListener("click", () => openAttendanceHistory(student));
      historyCell.append(historyButton);
      const profileCell = document.createElement("td");
      const profileButton = document.createElement("button");
      profileButton.className = "text-button";
      profileButton.type = "button";
      profileButton.textContent = "Full profile";
      profileButton.addEventListener("click", () => openStudentProfile(student));
      profileCell.append(profileButton);
      row.append(nameCell, departmentCell, courseCell, studyCell, transportCell, attendanceCell, statusCell, profileCell, historyCell);

      if (state.user?.role === "admin") {
        const actions = document.createElement("td");
        const group = document.createElement("div");
        group.className = "row-actions";
        const edit = document.createElement("button");
        edit.className = "row-action";
        edit.type = "button";
        edit.title = "Edit student";
        edit.setAttribute("aria-label", `Edit ${student.name}`);
        edit.textContent = "✎";
        edit.addEventListener("click", () => openStudentDialog(student));
        const remove = document.createElement("button");
        remove.className = "row-action danger";
        remove.type = "button";
        remove.title = "Archive student";
        remove.setAttribute("aria-label", `Archive ${student.name}`);
        remove.textContent = "⌫";
        remove.addEventListener("click", () => deleteStudent(student));
        group.append(edit);
        if (student.status !== "withdrawn") group.append(remove);
        actions.append(group);
        row.append(actions);
      }
      rows.append(row);
    });

    $("#studentCount").textContent = state.students.length.toLocaleString();
    $("#studentResults").textContent = `${filtered.length} ${filtered.length === 1 ? "student" : "students"}`;
    $("#studentsEmpty").classList.toggle("hidden", filtered.length !== 0);
    const recent = state.students.slice(-5).reverse();
    const recentList = $("#recentStudents");
    recentList.replaceChildren();
    recent.forEach(student => {
      const row = document.createElement("div");
      row.className = "recent-row";
      const identity = document.createElement("div");
      identity.className = "student-identity";
      const avatar = document.createElement("span");
      avatar.className = "mini-avatar";
      avatar.textContent = student.name.trim().slice(0, 1).toUpperCase();
      const nameWrap = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = student.name;
      const subtitle = document.createElement("small");
      subtitle.textContent = `Student #${student.id}`;
      nameWrap.append(name, subtitle);
      identity.append(avatar, nameWrap);
      const age = document.createElement("div");
      age.className = "recent-age";
      const ageLabel = document.createElement("span");
      ageLabel.textContent = "Age";
      const ageValue = document.createElement("strong");
      ageValue.textContent = `${student.age} years`;
      age.append(ageLabel, ageValue);
      const department = document.createElement("div");
      department.className = "recent-department";
      const departmentLabel = document.createElement("span");
      departmentLabel.textContent = "Department";
      const departmentValue = document.createElement("strong");
      departmentValue.textContent = [student.departmentCode, student.departmentName].filter(Boolean).join(" · ") || "Unassigned";
      department.append(departmentLabel, departmentValue);
      row.append(identity, age, department);
      recentList.append(row);
    });
    $("#recentEmpty").classList.toggle("hidden", recent.length !== 0);
  }

  async function loadAttendance() {
    const date = $("#attendanceDate").value;
    if (!date) return;
    const departmentId = $("#attendanceDepartmentFilter").value;
    const query = new URLSearchParams({ date });
    if (departmentId) query.set("departmentId", departmentId);
    try {
      const result = await api(`/attendance?${query}`);
      state.attendance = result.data || [];
      renderAttendance();
    } catch (error) { toast(error.message, true); }
  }

  function renderAttendance() {
    const rows = $("#attendanceRows");
    rows.replaceChildren();
    state.attendance.forEach(record => {
      const row = document.createElement("tr");
      const studentCell = document.createElement("td");
      const identity = document.createElement("div");
      identity.className = "student-identity";
      const avatar = document.createElement("span");
      avatar.className = "mini-avatar";
      avatar.textContent = record.name.trim().slice(0, 1).toUpperCase();
      const details = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = record.name;
      const admission = document.createElement("small");
      admission.textContent = record.admissionNo;
      details.append(name, admission);
      identity.append(avatar, details);
      studentCell.append(identity);
      const departmentCell = document.createElement("td");
      departmentCell.textContent = record.departmentName;
      const statusCell = document.createElement("td");
      const noteCell = document.createElement("td");
      if (state.user?.role === "admin") {
        const select = document.createElement("select");
        select.className = "attendance-select";
        select.setAttribute("aria-label", `Attendance for ${record.name}`);
        const options = [["", "Not marked"], ["present", "Present"], ["absent", "Absent"], ["late", "Late"], ["excused", "Excused"]];
        options.forEach(([value, label]) => {
          const option = document.createElement("option");
          option.value = value;
          option.textContent = label;
          select.append(option);
        });
        select.value = record.status || "";
        select.addEventListener("change", () => {
          record.status = select.value || null;
          updateAttendanceStats();
        });
        statusCell.append(select);
        const remarks = document.createElement("input");
        remarks.className = "attendance-note";
        remarks.maxLength = 500;
        remarks.placeholder = "Optional note";
        remarks.value = record.remarks || "";
        remarks.setAttribute("aria-label", `Attendance note for ${record.name}`);
        noteCell.append(remarks);
      } else {
        const pill = document.createElement("span");
        pill.className = `status-pill ${record.status ? `attendance-${record.status}` : "status-inactive"}`;
        pill.textContent = record.status || "Not marked";
        statusCell.append(pill);
        noteCell.textContent = record.remarks || "—";
      }
      row.dataset.studentId = String(record.studentId);
      row.append(studentCell, departmentCell, statusCell, noteCell);
      rows.append(row);
    });
    $("#attendanceResults").textContent = `${state.attendance.length} active ${state.attendance.length === 1 ? "student" : "students"}`;
    $("#attendanceEmpty").classList.toggle("hidden", state.attendance.length !== 0);
    updateAttendanceStats();
  }

  function updateAttendanceStats() {
    const counts = { present: 0, absent: 0, late: 0, excused: 0 };
    state.attendance.forEach(record => { if (record.status && counts[record.status] !== undefined) counts[record.status]++; });
    Object.entries(counts).forEach(([status, count]) => { $(`#${status}Count`).textContent = String(count); });
    const denominator = Object.values(counts).reduce((sum, count) => sum + count, 0) - counts.excused;
    const rate = denominator ? Math.round(((counts.present + counts.late) / denominator) * 100) : 0;
    $("#dailyRate").textContent = `${rate}%`;
  }

  async function loadAttendanceSummary() {
    const today = new Date().toISOString().slice(0, 10);
    const query = new URLSearchParams({ from: "1970-01-01", to: today });
    try {
      const result = await api(`/attendance/summary?${query}`);
      const summary = result.data;
      $("#attendanceRate").textContent = `${summary.attendanceRate}%`;
      const markedDays = summary.total - summary.excused;
      $("#attendanceMeta").textContent = markedDays ? `${summary.present + summary.late} present or late · ${markedDays} marked days` : "No attendance has been marked yet";
    } catch (error) { toast(error.message, true); }
  }

  async function openAttendanceHistory(student) {
    $("#historyTitle").textContent = student.name;
    const rows = $("#historyRows");
    rows.replaceChildren();
    try {
      const result = await api(`/attendance/student/${student.id}`);
      const records = result.data || [];
      records.forEach(record => {
        const row = document.createElement("div");
        row.className = "history-row";
        const date = document.createElement("span");
        date.className = "history-date";
        date.textContent = record.attendanceDate;
        const status = document.createElement("span");
        status.className = `status-pill attendance-${record.status}`;
        status.textContent = record.status;
        row.append(date, status);
        if (record.remarks) {
          const remarks = document.createElement("span");
          remarks.className = "history-remark";
          remarks.textContent = record.remarks;
          row.append(remarks);
        }
        rows.append(row);
      });
      $("#historyEmpty").classList.toggle("hidden", records.length !== 0);
      $("#historyDialog").showModal();
    } catch (error) { toast(error.message, true); }
  }

  function openStudentProfile(student) {
    $("#profileTitle").textContent = student.name;
    $("#profileSubtitle").textContent = `${student.departmentCode} · ${student.departmentName} · Admission ${student.admissionNo}`;
    loadStudentPhoto(student.id, $("#profilePhoto"));
    const fields = [
      ["Admission number", student.admissionNo], ["Roll number", student.rollNo],
      ["Overall attendance", student.attendancePercentage === null || student.attendancePercentage === undefined ? "No records yet" : `${student.attendancePercentage}% (${student.attendedDays} of ${student.attendanceDays} days)`],
      ["Department", student.departmentName], ["Section", student.sectionName], ["Course / program", student.course],
      ["Hostel / commute", ({ hostel: "Hostel", day_scholar: "Day Scholar", college_bus: "College Bus" })[student.transportMode]],
      ["Year of study", student.yearOfStudy], ["Semester", student.semester],
      ["Date of birth", student.dateOfBirth], ["Age", student.age], ["Gender", student.gender],
      ["Height", student.heightCm === null || student.heightCm === undefined ? null : `${student.heightCm} cm`],
      ["Weight", student.weightKg === null || student.weightKg === undefined ? null : `${student.weightKg} kg`],
      ["Blood group", student.bloodGroup], ["Email", student.email], ["Phone", student.phone],
      ["Current address", student.address], ["Permanent address", student.permanentAddress],
      ["Guardian name", student.guardianName], ["Guardian phone", student.guardianPhone],
      ["Emergency contact", student.emergencyContact], ["Enrollment date", student.enrolledOn],
      ["Status", student.status]
    ];
    const grid = $("#profileGrid");
    grid.replaceChildren();
    fields.forEach(([label, value]) => {
      if (value === null || value === undefined || value === "") return;
      const item = document.createElement("div");
      item.className = `profile-item${label.includes("address") ? " profile-wide" : ""}`;
      const key = document.createElement("span");
      key.textContent = label;
      const content = document.createElement("strong");
      content.textContent = String(value);
      item.append(key, content);
      grid.append(item);
    });
    $("#profileDialog").showModal();
  }

  async function saveAttendance() {
    const records = [];
    $$("#attendanceRows tr").forEach(row => {
      const status = row.querySelector(".attendance-select")?.value;
      if (!status) return;
      records.push({
        studentId: Number(row.dataset.studentId),
        status,
        remarks: row.querySelector(".attendance-note")?.value.trim() || null
      });
    });
    if (!records.length) return toast("Select an attendance status for at least one student", true);
    const button = $("#saveAttendance");
    button.disabled = true;
    try {
      await api("/attendance/bulk", { method: "POST", body: { date: $("#attendanceDate").value, records } });
      toast(`Attendance saved for ${records.length} students`);
      await loadAttendance();
      await loadStudents();
      await loadAttendanceSummary();
    } catch (error) { toast(error.message, true); }
    finally { button.disabled = false; }
  }

  async function loadUsers() {
    if (state.user?.role !== "admin") return;
    try {
      const result = await api("/users");
      state.users = result.data || [];
      setOptions($("#timetableInstructor"), state.users.filter(user => user.isActive), "Unassigned");
      renderUsers();
    } catch (error) {
      toast(error.message, true);
    }
  }

  function renderUsers() {
    const rows = $("#userRows");
    rows.replaceChildren();
    state.users.forEach(user => {
      const row = document.createElement("tr");
      const account = document.createElement("td");
      const identity = document.createElement("div");
      identity.className = "student-identity";
      const avatar = document.createElement("span");
      avatar.className = "mini-avatar";
      avatar.textContent = user.name.trim().slice(0, 1).toUpperCase();
      const details = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = user.name;
      const email = document.createElement("small");
      email.textContent = user.email;
      details.append(name, email);
      identity.append(avatar, details);
      account.append(identity);

      const roleCell = document.createElement("td");
      const role = document.createElement("span");
      role.className = `role-pill role-${user.role}`;
      role.textContent = user.role;
      roleCell.append(role);
      const statusCell = document.createElement("td");
      const status = document.createElement("span");
      status.className = `status-pill ${user.isActive ? "status-active" : "status-inactive"}`;
      const dot = document.createElement("i");
      dot.className = "status-dot";
      status.append(dot, document.createTextNode(user.isActive ? "Active" : "Inactive"));
      statusCell.append(status);
      const idCell = document.createElement("td");
      idCell.className = "joined-date";
      idCell.textContent = `#${user.id}`;
      const actionsCell = document.createElement("td");
      if (user.id !== state.user.id) {
        const group = document.createElement("div");
        group.className = "row-actions";
        const roleSelect = document.createElement("select");
        roleSelect.className = "small-select";
        roleSelect.setAttribute("aria-label", `Set ${user.name}'s role`);
        ["user", "admin"].forEach(roleName => {
          const option = document.createElement("option");
          option.value = roleName;
          option.textContent = roleName === "admin" ? "Admin" : "User";
          roleSelect.append(option);
        });
        roleSelect.value = user.role;
        roleSelect.addEventListener("change", () => updateUser(user, { role: roleSelect.value }));
        group.append(roleSelect);
        if (user.isActive) {
          const deactivate = document.createElement("button");
          deactivate.className = "row-action danger";
          deactivate.type = "button";
          deactivate.title = "Deactivate account";
          deactivate.setAttribute("aria-label", `Deactivate ${user.name}`);
          deactivate.textContent = "⌫";
          deactivate.addEventListener("click", () => deactivateUser(user));
          group.append(deactivate);
        }
        actionsCell.append(group);
      } else {
        const self = document.createElement("span");
        self.className = "row-meta";
        self.textContent = "You";
        actionsCell.append(self);
      }
      row.append(account, roleCell, statusCell, idCell, actionsCell);
      rows.append(row);
    });
    $("#userCount").textContent = state.users.filter(user => user.isActive).length.toLocaleString();
    $("#userResults").textContent = `${state.users.length} ${state.users.length === 1 ? "account" : "accounts"}`;
    $("#usersEmpty").classList.toggle("hidden", state.users.length !== 0);
  }

  async function updateUser(user, changes) {
    try {
      await api(`/users/${user.id}`, { method: "PATCH", body: changes });
      toast("Account updated");
      await loadUsers();
    } catch (error) {
      toast(error.message, true);
      await loadUsers();
    }
  }

  async function deactivateUser(user) {
    if (!confirm(`Deactivate ${user.name}'s account? They will lose access immediately.`)) return;
    try {
      await api(`/users/${user.id}`, { method: "DELETE" });
      toast("Account deactivated");
      await loadUsers();
    } catch (error) {
      toast(error.message, true);
    }
  }

  async function loadTimetable() {
    const departmentSelect = $("#timetableDepartment");
    const sectionSelect = $("#timetableSection");
    try {
      if (departmentSelect.value) {
        if (sectionSelect.dataset.departmentId !== departmentSelect.value) await loadSectionOptions(departmentSelect, sectionSelect);
      } else if (sectionSelect.dataset.departmentId !== "") {
        sectionSelect.dataset.departmentId = "";
        setOptions(sectionSelect, [], "All sections");
      }
      const query = new URLSearchParams();
      if (departmentSelect.value) query.set("departmentId", departmentSelect.value);
      if (sectionSelect.value) query.set("sectionId", sectionSelect.value);
      const queryString = query.toString();
      const result = await api(`/timetable${queryString ? `?${queryString}` : ""}`);
      state.timetable = result.data || [];
      renderTimetable();
    } catch (error) { toast(error.message, true); }
  }

  function renderTimetable() {
    const rows = $("#timetableRows");
    rows.replaceChildren();
    for (const entry of state.timetable) {
      const row = document.createElement("tr");
      [entry.dayName, `${String(entry.startTime).slice(0, 5)}–${String(entry.endTime).slice(0, 5)}`, entry.subject, `${entry.departmentCode} · ${entry.sectionName}`, entry.room || "—", entry.instructorName || "—"].forEach(value => {
        const cell = document.createElement("td"); cell.textContent = value; row.append(cell);
      });
      if (state.user?.role === "admin") {
        const cell = document.createElement("td");
        const remove = document.createElement("button"); remove.className = "row-action danger"; remove.type = "button"; remove.textContent = "×"; remove.title = "Delete timetable entry";
        remove.addEventListener("click", async () => { if (!confirm("Delete this timetable entry?")) return; try { await api(`/timetable/${entry.id}`, { method: "DELETE" }); await loadTimetable(); } catch (error) { toast(error.message, true); } });
        cell.append(remove); row.append(cell);
      }
      rows.append(row);
    }
    $("#timetableEmpty").classList.toggle("hidden", state.timetable.length > 0);
  }

  async function loadLeaves() {
    try {
      const result = await api("/staff/leaves");
      state.leaves = result.data || [];
      const rows = $("#leaveRows"); rows.replaceChildren();
      state.leaves.forEach(leave => {
        const row = document.createElement("tr");
        [leave.staffName, leave.leaveType, `${leave.startDate} – ${leave.endDate}`, leave.reason || "—", leave.status].forEach(value => { const cell = document.createElement("td"); cell.textContent = value; row.append(cell); });
        if (state.user?.role === "admin") {
          const cell = document.createElement("td");
          if (leave.status === "pending") for (const status of ["approved", "rejected"]) {
            const button = document.createElement("button"); button.className = "text-button"; button.type = "button"; button.textContent = status;
            button.addEventListener("click", async () => { try { await api(`/staff/leaves/${leave.id}`, { method: "PATCH", body: { status } }); await loadLeaves(); } catch (error) { toast(error.message, true); } });
            cell.append(button);
          }
          row.append(cell);
        }
        rows.append(row);
      });
      $("#leaveEmpty").classList.toggle("hidden", state.leaves.length > 0);
    } catch (error) { toast(error.message, true); }
  }

  async function loadLowAttendance() {
    try {
      const query = new URLSearchParams({ threshold: $("#reportThreshold").value || "75" });
      if ($("#reportDepartment").value) query.set("departmentId", $("#reportDepartment").value);
      if ($("#reportFrom").value) query.set("from", $("#reportFrom").value);
      if ($("#reportTo").value) query.set("to", $("#reportTo").value);
      const result = await api(`/reports/attendance-low?${query}`);
      state.lowAttendance = result.data || [];
      const rows = $("#lowAttendanceRows"); rows.replaceChildren();
      state.lowAttendance.forEach(record => {
        const row = document.createElement("tr");
        [`${record.name} · ${record.admissionNo}`, `${record.departmentCode} · ${record.departmentName}${record.sectionName ? ` · ${record.sectionName}` : ""}`, record.attendedDays, record.markedDays, `${record.attendanceRate}%`].forEach(value => { const cell = document.createElement("td"); cell.textContent = String(value); row.append(cell); });
        rows.append(row);
      });
      $("#lowAttendanceEmpty").classList.toggle("hidden", state.lowAttendance.length > 0);
    } catch (error) { toast(error.message, true); }
  }

  async function loadAudit() {
    try {
      const result = await api("/audit-logs");
      const rows = $("#auditRows"); rows.replaceChildren();
      (result.data || []).forEach(entry => {
        const row = document.createElement("tr");
        [new Date(entry.createdAt).toLocaleString(), entry.actorName, entry.action, entry.resource, entry.resourceId || "—"].forEach(value => { const cell = document.createElement("td"); cell.textContent = String(value); row.append(cell); });
        rows.append(row);
      });
      $("#auditEmpty").classList.toggle("hidden", rows.children.length > 0);
    } catch (error) { toast(error.message, true); }
  }

  function fillCampusSelect(selector, items, placeholder, label) {
    const select = $(selector); select.replaceChildren();
    const empty = document.createElement("option"); empty.value = ""; empty.textContent = placeholder; select.append(empty);
    items.forEach(item => { const option = document.createElement("option"); option.value = String(item.id); option.textContent = label(item); select.append(option); });
  }
  function campusCell(row, value) { const cell = document.createElement("td"); cell.textContent = value === null || value === undefined || value === "" ? "—" : String(value); row.append(cell); return cell; }
  function campusAction(row, label, action) { const cell = document.createElement("td"); cell.className = "admin-only"; cell.classList.toggle("hidden", state.user?.role !== "admin"); const button = document.createElement("button"); button.type = "button"; button.className = "text-button"; button.textContent = label; button.addEventListener("click", action); cell.append(button); row.append(cell); }

  async function loadTeachers() {
    try { const result = await api("/teachers"); const rows = $("#teacherRows"); rows.replaceChildren(); (result.data || []).forEach(item => { const row = document.createElement("tr"); campusCell(row,item.name);campusCell(row,item.designation);campusCell(row,item.departmentName);campusCell(row,item.email);campusCell(row,item.phone);campusAction(row,"Delete",async()=>{if(!confirm(`Delete ${item.name}?`))return;try{await api(`/teachers/${item.id}`,{method:"DELETE"});loadTeachers();}catch(e){toast(e.message,true);}});rows.append(row); }); $("#teachersEmpty").classList.toggle("hidden",rows.children.length>0); fillCampusSelect("#teacherDepartment",state.departments,"No department",item=>item.name); } catch(e){toast(e.message,true);}
  }
  async function loadCourses() {
    try { const result=await api("/courses");const rows=$("#courseRows");rows.replaceChildren();(result.data||[]).forEach(item=>{const row=document.createElement("tr");campusCell(row,item.code);campusCell(row,item.name);campusCell(row,item.departmentName);campusCell(row,item.credits);campusAction(row,"Delete",async()=>{if(!confirm(`Delete course ${item.code}?`))return;try{await api(`/courses/${item.id}`,{method:"DELETE"});loadCourses();}catch(e){toast(e.message,true);}});rows.append(row);});$("#coursesEmpty").classList.toggle("hidden",rows.children.length>0);fillCampusSelect("#courseDepartment",state.departments.filter(d=>d.isActive),"Choose department",d=>d.name);fillCampusSelect("#examCourse",result.data||[],"Choose course",c=>`${c.code} · ${c.name}`);}catch(e){toast(e.message,true);}
  }
  async function loadFees() {
    try { if(!state.students.length) await loadStudents();const result=await api("/fees");const rows=$("#feeRows");rows.replaceChildren();(result.data||[]).forEach(item=>{const row=document.createElement("tr");campusCell(row,`${item.studentName} · ${item.admissionNo}`);campusCell(row,item.title);campusCell(row,`₹${Number(item.amount).toFixed(2)}`);campusCell(row,`₹${Number(item.amountPaid).toFixed(2)}`);campusCell(row,item.dueDate);campusCell(row,item.status);const cell=document.createElement("td");cell.className="admin-only";cell.classList.toggle("hidden",state.user?.role!=="admin");const input=document.createElement("input");input.type="number";input.min="0";input.max=String(item.amount);input.step="0.01";input.value=String(item.amountPaid);input.className="small-select";const button=document.createElement("button");button.type="button";button.className="text-button";button.textContent="Save";button.addEventListener("click",async()=>{try{await api(`/fees/${item.id}`,{method:"PATCH",body:{amountPaid:Number(input.value)}});loadFees();}catch(e){toast(e.message,true);}});cell.append(input,button);row.append(cell);rows.append(row);});$("#feesEmpty").classList.toggle("hidden",rows.children.length>0);fillCampusSelect("#feeStudent",state.students.filter(s=>s.status==="active"),"Choose student",s=>`${s.name} · ${s.admissionNo}`);}catch(e){toast(e.message,true);}
  }
  async function loadExamsAndResults() {
    try { if(!state.students.length)await loadStudents();const[examResult,resultResult]=await Promise.all([api("/exams"),api("/results")]);const exams=examResult.data||[],rows=$("#resultRows");rows.replaceChildren();(resultResult.data||[]).forEach(item=>{const row=document.createElement("tr");campusCell(row,`${item.studentName} · ${item.admissionNo}`);campusCell(row,item.examName);campusCell(row,item.courseCode);campusCell(row,item.marks);campusCell(row,item.maxMarks);campusCell(row,item.grade);rows.append(row);});$("#resultsEmpty").classList.toggle("hidden",rows.children.length>0);fillCampusSelect("#examCourse",(await api("/courses")).data||[],"Choose course",c=>`${c.code} · ${c.name}`);fillCampusSelect("#resultExam",exams,"Choose exam",e=>`${e.name} · ${e.courseCode}`);fillCampusSelect("#resultStudent",state.students.filter(s=>s.status==="active"),"Choose student",s=>`${s.name} · ${s.admissionNo}`);}catch(e){toast(e.message,true);}
  }
  async function loadNotifications() {
    try {const result=await api("/notifications"),notices=result.data||[],list=$("#notificationList");list.replaceChildren();const unread=notices.filter(n=>!n.isRead).length;$("#notificationBadge").textContent=String(unread);$("#notificationBadge").classList.toggle("hidden",unread===0);notices.forEach(item=>{const card=document.createElement("article");card.className=`panel notification-card${item.isRead?"":" notification-unread"}`;const title=document.createElement("h3");title.textContent=item.title;const message=document.createElement("p");message.textContent=item.message;const date=document.createElement("small");date.textContent=new Date(item.createdAt).toLocaleString();card.append(title,message,date);if(!item.isRead){const button=document.createElement("button");button.className="text-button";button.type="button";button.textContent="Mark as read";button.addEventListener("click",async()=>{try{await api(`/notifications/${item.id}/read`,{method:"PATCH",body:{}});loadNotifications();}catch(e){toast(e.message,true);}});card.append(button);}list.append(card);});$("#notificationsEmpty").classList.toggle("hidden",notices.length>0);}catch(e){toast(e.message,true);}
  }
  async function loadSettings() {
    try{const result=await api("/settings");$("#settingsTheme").value=result.data.theme;$("#settingsNotifications").checked=Boolean(result.data.notificationsEnabled);applyTheme(result.data.theme);}catch(e){toast(e.message,true);}
  }
  function applyTheme(theme){document.documentElement.dataset.theme=theme==="system"?(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):theme;}

  async function exportStudentsCSV() {
    try {
      const result = await api("/students");
      const columns = [["name", "name"], ["admissionNo", "admissionNo"], ["rollNo", "rollNo"], ["departmentCode", "departmentCode"], ["sectionName", "section"], ["dateOfBirth", "dateOfBirth"], ["age", "age"], ["heightCm", "heightCm"], ["weightKg", "weightKg"], ["gender", "gender"], ["bloodGroup", "bloodGroup"], ["email", "email"], ["phone", "phone"], ["address", "address"], ["permanentAddress", "permanentAddress"], ["guardianName", "guardianName"], ["guardianPhone", "guardianPhone"], ["emergencyContact", "emergencyContact"], ["yearOfStudy", "yearOfStudy"], ["semester", "semester"], ["enrolledOn", "enrolledOn"], ["course", "course"], ["transportMode", "transportMode"], ["status", "status"]];
      downloadCSV("students.csv", columns, result.data || []);
    } catch (error) { toast(error.message, true); }
  }

  async function importStudentsCSV(file) {
    try {
      const records = parseCSV(await file.text());
      if (!records.length) throw new Error("The CSV file has no student rows");
      if (records.length > 1000) throw new Error("Import up to 1,000 students at a time");
      const sectionsByDepartment = new Map();
      const students = [];
      for (const record of records) {
        const departmentKey = record.departmentcode || record.department || "";
        const department = state.departments.find(item => item.code.toLowerCase() === departmentKey.toLowerCase() || item.name.toLowerCase() === departmentKey.toLowerCase());
        if (!department) { students.push({ name: "", admissionNo: "", course: "", departmentId: 0 }); continue; }
        let sectionId = null;
        if (record.section) {
          if (!sectionsByDepartment.has(department.id)) {
            const sectionResult = await api(`/departments/${department.id}/sections`);
            sectionsByDepartment.set(department.id, sectionResult.data || []);
          }
          sectionId = sectionsByDepartment.get(department.id).find(section => section.name.toLowerCase() === record.section.toLowerCase())?.id || -1;
        }
        const student = { ...record, departmentId: department.id, sectionId };
        delete student.departmentcode; delete student.department; delete student.section;
        for (const field of ["age", "heightcm", "weightkg", "yearofstudy", "semester"]) if (student[field] !== undefined) { const key = ({ yearofstudy: "yearOfStudy", heightcm: "heightCm", weightkg: "weightKg" })[field] || field; if (student[field] === "" && field === "age") delete student[key]; else student[key] = student[field] ? Number(student[field]) : null; delete student[field]; }
        for (const field of ["admissionno", "rollno", "dateofbirth", "bloodgroup", "permanentaddress", "guardianname", "guardianphone", "emergencycontact", "enrolledon", "transportmode"]) if (student[field] !== undefined) {
          const key = ({ admissionno: "admissionNo", rollno: "rollNo", dateofbirth: "dateOfBirth", bloodgroup: "bloodGroup", permanentaddress: "permanentAddress", guardianname: "guardianName", guardianphone: "guardianPhone", emergencycontact: "emergencyContact", enrolledon: "enrolledOn", transportmode: "transportMode" })[field]; student[key] = student[field] || null; delete student[field];
        }
        if (student.transportMode) student.transportMode = student.transportMode.trim().toLowerCase().replace(/[ -]+/g, "_");
        for (const field of ["gender", "email", "phone", "address"]) if (student[field] === "") student[field] = null;
        for (const field of ["course", "status", "transportMode"]) if (student[field] === "") delete student[field];
        students.push(student);
      }
      const result = await api("/students/import", { method: "POST", body: { students } });
      await loadStudents();
      toast(`${result.importedCount} student(s) imported${result.errors?.length ? `; ${result.errors.length} row(s) need attention` : ""}`, Boolean(result.errors?.length));
      if (result.errors?.length) alert(result.errors.slice(0, 10).map(error => `Row ${error.row}: ${error.message}`).join("\n"));
    } catch (error) { toast(error.message, true); }
    finally { $("#studentsCsvFile").value = ""; }
  }

  async function openTimetableDialog() {
    $("#timetableForm").reset();
    populateSelect($("#timetableFormDepartment"), "Choose department", state.departments.filter(item => item.isActive));
    setOptions($("#timetableFormSection"), [], "Choose department first");
    setOptions($("#timetableInstructor"), state.users.filter(user => user.isActive), "Unassigned");
    $("#timetableFormError").classList.add("hidden");
    $("#timetableDialog").showModal();
  }

  async function openStudentDialog(student = null) {
    $("#studentForm").reset();
    state.pendingStudentPhoto = null;
    const photoPreview = $("#studentPhotoPreview");
    if (photoPreview.dataset.objectUrl) URL.revokeObjectURL(photoPreview.dataset.objectUrl);
    delete photoPreview.dataset.objectUrl;
    photoPreview.dataset.studentId = student ? String(student.id) : "";
    photoPreview.classList.add("hidden");
    photoPreview.removeAttribute("src");
    $("#studentFormError").classList.add("hidden");
    $("#studentId").value = student ? String(student.id) : "";
    if (student) loadStudentPhoto(student.id, $("#studentPhotoPreview"));
    $("#dialogTitle").textContent = student ? "Edit student" : "Add a student";
    $("#studentName").value = student?.name || "";
    $("#studentAdmissionNo").value = student?.admissionNo || "";
    $("#studentRollNo").value = student?.rollNo || "";
    populateDepartmentFilters();
    $("#studentDepartment").value = student?.departmentId ? String(student.departmentId) : "";
    await loadDepartmentSections(student?.departmentId || "", student?.sectionId || "");
    $("#studentDob").value = student?.dateOfBirth || "";
    $("#studentAge").value = student?.age || "";
    $("#studentHeightCm").value = student?.heightCm ?? "";
    $("#studentWeightKg").value = student?.weightKg ?? "";
    $("#studentGender").value = student?.gender || "";
    $("#studentBloodGroup").value = student?.bloodGroup || "";
    $("#studentEmail").value = student?.email || "";
    $("#studentPhone").value = student?.phone || "";
    $("#studentCourse").value = student?.course || "";
    $("#studentTransportMode").value = student?.transportMode || "";
    $("#studentYear").value = student?.yearOfStudy || "";
    $("#studentSemester").value = student?.semester || "";
    $("#studentEnrolledOn").value = student?.enrolledOn || "";
    $("#studentStatus").value = student?.status || "active";
    $("#studentGuardian").value = student?.guardianName || "";
    $("#studentGuardianPhone").value = student?.guardianPhone || "";
    $("#studentEmergencyContact").value = student?.emergencyContact || "";
    $("#studentAddress").value = student?.address || "";
    $("#studentPermanentAddress").value = student?.permanentAddress || "";
    $("#saveStudent").innerHTML = student ? 'Save changes <span>→</span>' : 'Save student <span>→</span>';
    studentDialog.showModal();
  }

  async function deleteStudent(student) {
    if (!confirm(`Delete ${student.name} from the student directory?`)) return;
    try {
      await api(`/students/${student.id}`, { method: "DELETE" });
      toast("Student archived; attendance history is kept");
      await loadStudents();
    } catch (error) {
      toast(error.message, true);
    }
  }

  authForm.addEventListener("submit", async event => {
    event.preventDefault();
    authError.classList.add("hidden");
    const isRegister = state.authMode === "register";
    const body = {
      email: $("#authEmail").value.trim(),
      password: $("#authPassword").value
    };
    if (isRegister) body.name = $("#authName").value.trim();
    const submit = $("#authSubmit");
    submit.disabled = true;
    submit.textContent = isRegister ? "Creating account…" : "Signing in…";
    try {
      const result = await api(isRegister ? "/auth/register" : "/auth/login", { method: "POST", body });
      state.token = result.token;
      sessionStorage.setItem(tokenKey, result.token);
      showApp(result.data);
    } catch (error) {
      authError.textContent = error.message;
      authError.classList.remove("hidden");
    } finally {
      submit.disabled = false;
      submit.innerHTML = isRegister ? 'Create account <span aria-hidden="true">→</span>' : 'Sign in <span aria-hidden="true">→</span>';
    }
  });

  $("#loginTab").addEventListener("click", () => setAuthMode("login"));
  $("#registerTab").addEventListener("click", () => setAuthMode("register"));
  $("#logoutButton").addEventListener("click", () => {
    state.token = null;
    sessionStorage.removeItem(tokenKey);
    showAuth();
  });
  $("#changePasswordButton").addEventListener("click", () => {
    $("#passwordForm").reset();
    $("#passwordFormError").classList.add("hidden");
    passwordDialog.showModal();
  });
  $("#closePasswordDialog").addEventListener("click", () => passwordDialog.close());
  $("#cancelPasswordDialog").addEventListener("click", () => passwordDialog.close());
  $("#passwordForm").addEventListener("submit", async event => {
    event.preventDefault();
    const save = $("#savePassword");
    save.disabled = true;
    try {
      await api("/auth/change-password", {
        method: "POST",
        body: { currentPassword: $("#currentPassword").value, newPassword: $("#newPassword").value }
      });
      passwordDialog.close();
      state.token = null;
      sessionStorage.removeItem(tokenKey);
      showAuth();
      toast("Password changed. Please sign in with your new password.");
    } catch (error) {
      const formError = $("#passwordFormError");
      formError.textContent = error.message;
      formError.classList.remove("hidden");
    } finally {
      save.disabled = false;
    }
  });
  $$(".nav-link").forEach(button => button.addEventListener("click", () => setView(button.dataset.view)));
  $$("[data-go]").forEach(button => button.addEventListener("click", () => setView(button.dataset.go)));
  $("#teacherForm").addEventListener("submit", async event => { event.preventDefault(); try { await api("/teachers", { method:"POST", body:{ name:$("#teacherName").value.trim(), email:$("#teacherEmail").value.trim()||null, phone:$("#teacherPhone").value.trim()||null, designation:$("#teacherDesignation").value.trim()||null, departmentId:$("#teacherDepartment").value?Number($("#teacherDepartment").value):null } }); event.target.reset(); toast("Teacher added"); await loadTeachers(); } catch(e){toast(e.message,true);} });
  $("#courseForm").addEventListener("submit", async event => { event.preventDefault(); try { await api("/courses", { method:"POST", body:{ code:$("#courseCode").value.trim(), name:$("#courseName").value.trim(), departmentId:Number($("#courseDepartment").value), credits:Number($("#courseCredits").value) } }); event.target.reset(); $("#courseCredits").value="3"; toast("Course added"); await loadCourses(); } catch(e){toast(e.message,true);} });
  $("#feeForm").addEventListener("submit", async event => { event.preventDefault(); try { await api("/fees", { method:"POST", body:{ studentId:Number($("#feeStudent").value), title:$("#feeTitle").value.trim(), amount:Number($("#feeAmount").value), dueDate:$("#feeDueDate").value||null } }); event.target.reset(); toast("Fee record added"); await loadFees(); } catch(e){toast(e.message,true);} });
  $("#examForm").addEventListener("submit", async event => { event.preventDefault(); try { await api("/exams", { method:"POST", body:{ name:$("#examName").value.trim(), courseId:Number($("#examCourse").value), examDate:$("#examDate").value||null, maxMarks:Number($("#examMaxMarks").value) } }); event.target.reset(); toast("Exam added"); await loadExamsAndResults(); } catch(e){toast(e.message,true);} });
  $("#resultForm").addEventListener("submit", async event => { event.preventDefault(); try { await api(`/results/${$("#resultExam").value}/${$("#resultStudent").value}`, { method:"PUT", body:{ marks:Number($("#resultMarks").value), grade:$("#resultGrade").value.trim()||null } }); event.target.reset(); toast("Result saved"); await loadExamsAndResults(); } catch(e){toast(e.message,true);} });
  $("#notificationForm").addEventListener("submit", async event => { event.preventDefault(); try { await api("/notifications", { method:"POST", body:{ title:$("#notificationTitle").value.trim(), message:$("#notificationMessage").value.trim() } }); event.target.reset(); toast("Notification published"); await loadNotifications(); } catch(e){toast(e.message,true);} });
  $("#settingsForm").addEventListener("submit", async event => { event.preventDefault(); try { const settings={theme:$("#settingsTheme").value,notificationsEnabled:$("#settingsNotifications").checked}; await api("/settings",{method:"PUT",body:settings}); applyTheme(settings.theme); $("#settingsMessage").textContent="Settings saved"; $("#settingsMessage").classList.remove("hidden"); } catch(e){$("#settingsMessage").textContent=e.message;$("#settingsMessage").classList.remove("hidden");} });
  $("#settingsTheme").addEventListener("change", event=>applyTheme(event.target.value));
  $("#settingsPasswordButton").addEventListener("click",()=>$("#changePasswordButton").click());
  $("#overviewAddButton").addEventListener("click", () => openStudentDialog());
  $("#studentsAddButton").addEventListener("click", () => openStudentDialog());
  $("#refreshStudents").addEventListener("click", loadStudents);
  $("#refreshUsers").addEventListener("click", loadUsers);
  $("#studentSearch").addEventListener("input", renderStudents);
  $("#studentDepartmentFilter").addEventListener("change", renderStudents);
  $("#studentDepartment").addEventListener("change", () => loadDepartmentSections($("#studentDepartment").value));
  $("#attendanceDepartmentFilter").addEventListener("change", loadAttendance);
  $("#attendanceDate").addEventListener("change", loadAttendance);
  $("#refreshAttendance").addEventListener("click", loadAttendance);
  $("#saveAttendance").addEventListener("click", saveAttendance);
  $("#timetableDepartment").addEventListener("change", async () => { $("#timetableSection").dataset.departmentId = ""; await loadSectionOptions($("#timetableDepartment"), $("#timetableSection")); await loadTimetable(); });
  $("#timetableSection").addEventListener("change", loadTimetable);
  $("#loadTimetableButton").addEventListener("click", loadTimetable);
  $("#addTimetableButton").addEventListener("click", openTimetableDialog);
  $("#closeTimetableDialog").addEventListener("click", () => $("#timetableDialog").close());
  $("#cancelTimetableDialog").addEventListener("click", () => $("#timetableDialog").close());
  $("#timetableFormDepartment").addEventListener("change", () => loadSectionOptions($("#timetableFormDepartment"), $("#timetableFormSection")));
  $("#timetableForm").addEventListener("submit", async event => {
    event.preventDefault();
    const errorNode = $("#timetableFormError"); errorNode.classList.add("hidden");
    try {
      await api("/timetable", { method: "POST", body: { sectionId: Number($("#timetableFormSection").value), subject: $("#timetableSubject").value.trim(), dayOfWeek: Number($("#timetableDay").value), startTime: $("#timetableStart").value, endTime: $("#timetableEnd").value, room: $("#timetableRoom").value.trim() || null, instructorId: $("#timetableInstructor").value ? Number($("#timetableInstructor").value) : null } });
      $("#timetableDialog").close(); toast("Timetable entry added"); await loadTimetable();
    } catch (error) { errorNode.textContent = error.message; errorNode.classList.remove("hidden"); }
  });
  $("#leaveForm").addEventListener("submit", async event => {
    event.preventDefault();
    const errorNode = $("#leaveFormError"); errorNode.classList.add("hidden");
    try {
      await api("/staff/leaves", { method: "POST", body: { leaveType: $("#leaveType").value.trim(), startDate: $("#leaveStart").value, endDate: $("#leaveEnd").value, reason: $("#leaveReason").value.trim() || null } });
      $("#leaveForm").reset(); toast("Leave request submitted"); await loadLeaves();
    } catch (error) { errorNode.textContent = error.message; errorNode.classList.remove("hidden"); }
  });
  $("#loadLowAttendance").addEventListener("click", loadLowAttendance);
  $("#exportLowAttendance").addEventListener("click", () => downloadCSV("low-attendance.csv", [["name", "Student"], ["admissionNo", "Admission number"], ["departmentName", "Department"], ["sectionName", "Section"], ["attendedDays", "Attended days"], ["markedDays", "Marked days"], ["attendanceRate", "Attendance %"]], state.lowAttendance));
  $("#refreshAudit").addEventListener("click", loadAudit);
  $("#importStudentsButton").addEventListener("click", () => $("#studentsCsvFile").click());
  $("#studentsCsvFile").addEventListener("change", event => { if (event.target.files[0]) importStudentsCSV(event.target.files[0]); });
  $("#exportStudentsButton").addEventListener("click", exportStudentsCSV);
  $("#downloadStudentTemplate").addEventListener("click", () => downloadCSV("student-import-template.csv", [["name", "name"], ["admissionNo", "admissionNo"], ["rollNo", "rollNo"], ["departmentCode", "departmentCode"], ["section", "section"], ["dateOfBirth", "dateOfBirth"], ["age", "age"], ["heightCm", "heightCm"], ["weightKg", "weightKg"], ["gender", "gender"], ["bloodGroup", "bloodGroup"], ["email", "email"], ["phone", "phone"], ["address", "address"], ["permanentAddress", "permanentAddress"], ["guardianName", "guardianName"], ["guardianPhone", "guardianPhone"], ["emergencyContact", "emergencyContact"], ["yearOfStudy", "yearOfStudy"], ["semester", "semester"], ["enrolledOn", "enrolledOn"], ["course", "course"], ["transportMode", "transportMode"], ["status", "status"]], []));
  $("#addDepartmentButton").addEventListener("click", () => openDepartmentDialog());
  $("#closeDepartmentDialog").addEventListener("click", () => $("#departmentDialog").close());
  $("#cancelDepartmentDialog").addEventListener("click", () => $("#departmentDialog").close());
  $("#closeSectionsDialog").addEventListener("click", () => $("#sectionsDialog").close());
  $("#cancelSectionsDialog").addEventListener("click", () => $("#sectionsDialog").close());
  $("#closeHistoryDialog").addEventListener("click", () => $("#historyDialog").close());
  $("#closeProfileDialog").addEventListener("click", () => $("#profileDialog").close());
  $("#closeDialog").addEventListener("click", () => studentDialog.close());
  $("#cancelDialog").addEventListener("click", () => studentDialog.close());

  $("#studentForm").addEventListener("submit", async event => {
    event.preventDefault();
    const id = $("#studentId").value;
    const ageValue = $("#studentAge").value;
    const body = {
      name: $("#studentName").value.trim(),
      admissionNo: $("#studentAdmissionNo").value.trim(),
      rollNo: $("#studentRollNo").value.trim() || null,
      departmentId: Number($("#studentDepartment").value),
      sectionId: $("#studentSection").value ? Number($("#studentSection").value) : null,
      dateOfBirth: $("#studentDob").value || null,
      gender: $("#studentGender").value || null,
      bloodGroup: $("#studentBloodGroup").value || null,
      email: $("#studentEmail").value.trim() || null,
      phone: $("#studentPhone").value.trim() || null,
      address: $("#studentAddress").value.trim() || null,
      permanentAddress: $("#studentPermanentAddress").value.trim() || null,
      guardianName: $("#studentGuardian").value.trim() || null,
      guardianPhone: $("#studentGuardianPhone").value.trim() || null,
      emergencyContact: $("#studentEmergencyContact").value.trim() || null,
      yearOfStudy: $("#studentYear").value ? Number($("#studentYear").value) : null,
      semester: $("#studentSemester").value ? Number($("#studentSemester").value) : null,
      enrolledOn: $("#studentEnrolledOn").value || null,
      course: $("#studentCourse").value.trim(),
      transportMode: $("#studentTransportMode").value || null,
      heightCm: $("#studentHeightCm").value ? Number($("#studentHeightCm").value) : null,
      weightKg: $("#studentWeightKg").value ? Number($("#studentWeightKg").value) : null,
      status: $("#studentStatus").value
    };
    if (ageValue) body.age = Number(ageValue);
    if (!body.age && !body.dateOfBirth) {
      const formError = $("#studentFormError");
      formError.textContent = "Enter age or date of birth";
      formError.classList.remove("hidden");
      return;
    }
    const save = $("#saveStudent");
    save.disabled = true;
    try {
      const saved = await api(id ? `/students/${id}` : "/students", { method: id ? "PUT" : "POST", body });
      if (state.pendingStudentPhoto) await api(`/students/${saved.data.id}/photo`, { method: "PUT", body: { photoData: state.pendingStudentPhoto } });
      studentDialog.close();
      toast(id ? "Student details updated" : "Student added to the directory");
      await loadStudents();
    } catch (error) {
      const formError = $("#studentFormError");
      formError.textContent = error.message;
      formError.classList.remove("hidden");
    } finally {
      save.disabled = false;
    }
  });

  $("#studentPhotoInput").addEventListener("change", event => {
    const file = event.target.files?.[0];
    if (!file) { state.pendingStudentPhoto = null; return; }
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
      event.target.value = "";
      state.pendingStudentPhoto = null;
      toast("Choose a JPG, PNG, or WebP photo up to 2 MB", true);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      state.pendingStudentPhoto = reader.result;
      $("#studentPhotoPreview").src = reader.result;
      $("#studentPhotoPreview").classList.remove("hidden");
    };
    reader.onerror = () => toast("Could not read the selected photo", true);
    reader.readAsDataURL(file);
  });

  $("#departmentForm").addEventListener("submit", async event => {
    event.preventDefault();
    const id = $("#departmentId").value;
    const body = {
      code: $("#departmentCode").value.trim(),
      name: $("#departmentName").value.trim(),
      headName: $("#departmentHead").value.trim() || null,
      description: $("#departmentDescription").value.trim() || null
    };
    if (id) body.isActive = $("#departmentStatus").value === "true";
    try {
      await api(id ? `/departments/${id}` : "/departments", { method: id ? "PATCH" : "POST", body });
      $("#departmentDialog").close();
      toast(id ? "Department updated" : "Department created");
      await loadDepartments();
      await loadStudents();
      await loadAttendance();
    } catch (error) {
      const formError = $("#departmentFormError");
      formError.textContent = error.message;
      formError.classList.remove("hidden");
    }
  });

  $("#sectionsForm").addEventListener("submit", async event => {
    event.preventDefault();
    const departmentId = $("#sectionsDepartmentId").value;
    const errorNode = $("#sectionsFormError");
    errorNode.classList.add("hidden");
    try {
      await api(`/departments/${departmentId}/sections`, { method: "POST", body: { name: $("#newSectionName").value.trim() } });
      $("#newSectionName").value = "";
      await loadSectionsForManager(departmentId);
      if ($("#studentDepartment").value === departmentId) await loadDepartmentSections(departmentId);
      toast("Section added");
    } catch (error) {
      errorNode.textContent = error.message;
      errorNode.classList.remove("hidden");
    }
  });

  async function boot() {
    $("#attendanceDate").value = new Date().toISOString().slice(0, 10);
    if (!state.token) return showAuth();
    try {
      const result = await api("/auth/me");
      showApp(result.data);
    } catch {
      state.token = null;
      sessionStorage.removeItem(tokenKey);
      showAuth();
    }
  }

  boot();
})();
