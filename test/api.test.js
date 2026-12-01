const { test } = require("node:test");
const assert = require("node:assert/strict");
const YAML = require("yaml");
const { app, pool, ensureDatabase, initializeDatabase } = require("../server");
const { ensureBootstrapAdmin } = require("../auth");

test("OpenAPI YAML defines the complete student CRUD contract", () => {
    const spec = YAML.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "openapi.yaml"), "utf8"));
    assert.equal(spec.openapi, "3.0.3");
    assert.deepEqual(Object.keys(spec.paths["/students/{id}"]).filter(key => ["get", "put", "delete"].includes(key)).sort(), ["delete", "get", "put"]);
    assert.ok(spec.paths["/students"].get && spec.paths["/students"].post);
    assert.ok(spec.paths["/auth/register"].post && spec.paths["/auth/login"].post);
    assert.ok(spec.paths["/auth/me"].get && spec.paths["/auth/change-password"].post);
    assert.ok(spec.paths["/users"].get && spec.paths["/users/{id}"].patch && spec.paths["/users/{id}"].delete);
    assert.ok(spec.paths["/departments"].get && spec.paths["/departments"].post);
    assert.ok(spec.paths["/departments/{id}/sections"].get && spec.paths["/departments/{id}/sections"].post);
    assert.ok(spec.paths["/attendance"].get && spec.paths["/attendance/bulk"].post);
    assert.ok(spec.paths["/attendance/summary"].get && spec.paths["/attendance/{id}"].patch);
    assert.ok(spec.paths["/timetable"].get && spec.paths["/staff/leaves"].post && spec.paths["/reports/attendance-low"].get && spec.paths["/audit-logs"].get);
    assert.ok(spec.paths["/students/import"].post);
    assert.ok(spec.components.securitySchemes.BearerAuth);
});

test("Student API serves local docs and rejects invalid input", async t => {
    const server = app.listen(0);
    await new Promise(resolve => server.once("listening", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));

    const openapi = await fetch(`${baseUrl}/openapi.yaml`);
    assert.equal(openapi.status, 200);
    assert.match(await openapi.text(), /openapi: 3\.0\.3/);
    const docs = await fetch(`${baseUrl}/api-docs/`);
    assert.equal(docs.status, 200);
    const dashboard = await fetch(`${baseUrl}/`);
    assert.equal(dashboard.status, 200);
    assert.match(await dashboard.text(), /CampusDesk/);
    assert.equal((await fetch(`${baseUrl}/styles.css`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/app.js`)).status, 200);

    const invalidJson = await fetch(`${baseUrl}/auth/register`, {
        method: "POST", headers: { "content-type": "application/json" }, body: "{bad json"
    });
    assert.equal(invalidJson.status, 400);

    const invalidRegistration = await fetch(`${baseUrl}/auth/register`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "", email: "bad", password: "short" })
    });
    assert.equal(invalidRegistration.status, 400);
    assert.equal((await fetch(`${baseUrl}/students/not-an-id`)).status, 401);
});

test("Authentication, authorization, users, and student API integrate with MySQL", async t => {
    try {
        await ensureDatabase();
        await initializeDatabase();
        await ensureBootstrapAdmin(pool);
    } catch (error) {
        t.skip(`MySQL or bootstrap admin is unavailable; configure .env (${error.code || error.message})`);
        await pool.end();
        return;
    }

    const server = app.listen(0);
    await new Promise(resolve => server.once("listening", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const createdStudentIds = [];
    let createdUserEmail = "";
    let testDepartmentId = null;
    t.after(async () => {
        if (createdStudentIds.length) {
            const placeholders = createdStudentIds.map(() => "?").join(",");
            await pool.execute(`DELETE FROM attendance_records WHERE student_id IN (${placeholders})`, createdStudentIds);
            await pool.execute(`DELETE FROM students WHERE id IN (${placeholders})`, createdStudentIds);
        }
        if (testDepartmentId) {
            await pool.execute("DELETE FROM timetable_entries WHERE section_id IN (SELECT id FROM sections WHERE department_id = ?)", [testDepartmentId]);
            await pool.execute("DELETE FROM sections WHERE department_id = ?", [testDepartmentId]);
            await pool.execute("DELETE FROM departments WHERE id = ?", [testDepartmentId]);
        }
        if (createdUserEmail) {
            const [testUsers] = await pool.execute("SELECT id FROM users WHERE email = ?", [createdUserEmail]);
            if (testUsers.length) await pool.execute("DELETE FROM staff_leaves WHERE user_id = ?", [testUsers[0].id]);
            await pool.execute("DELETE FROM users WHERE email = ?", [createdUserEmail]);
        }
        await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        await pool.end();
    });

    assert.equal((await fetch(`${baseUrl}/students`)).status, 401);

    const adminLoginResponse = await fetch(`${baseUrl}/auth/login`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: process.env.BOOTSTRAP_ADMIN_EMAIL, password: process.env.BOOTSTRAP_ADMIN_PASSWORD })
    });
    assert.equal(adminLoginResponse.status, 200);
    const adminLogin = await adminLoginResponse.json();
    const adminToken = adminLogin.token;
    assert.equal(adminLogin.data.role, "admin");
    assert.equal("password_hash" in adminLogin.data, false);

    const departmentsResponse = await fetch(`${baseUrl}/departments`, { headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(departmentsResponse.status, 200);
    const departmentsData = (await departmentsResponse.json()).data;
    const generalDepartment = departmentsData.find(department => department.code === "GEN");
    assert.ok(generalDepartment);
    const seededCodes = new Set(departmentsData.map(department => department.code));
    for (const code of ["CSE", "IT", "EEE", "ECE", "MECH", "CIVIL", "AIDS", "AIML", "CSBS", "MED", "MBA"]) assert.ok(seededCodes.has(code), `missing seeded department ${code}`);
    const cseDepartment = departmentsData.find(department => department.code === "CSE");
    const defaultSectionsResponse = await fetch(`${baseUrl}/departments/${cseDepartment.id}/sections`, { headers: { authorization: `Bearer ${adminToken}` } });
    assert.deepEqual((await defaultSectionsResponse.json()).data.map(section => section.name), ["A", "B", "C"]);
    const departmentCode = `T${Date.now().toString().slice(-7)}`;
    const departmentName = `API Test Department ${Date.now()}`;
    const createDepartmentResponse = await fetch(`${baseUrl}/departments`, {
        method: "POST", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({ code: departmentCode, name: departmentName, description: "Temporary test department", headName: "Test Head" })
    });
    assert.equal(createDepartmentResponse.status, 201);
    const testDepartment = (await createDepartmentResponse.json()).data;
    testDepartmentId = testDepartment.id;

    const createSectionResponse = await fetch(`${baseUrl}/departments/${testDepartmentId}/sections`, {
        method: "POST", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({ name: "A" })
    });
    assert.equal(createSectionResponse.status, 201);
    const testSection = (await createSectionResponse.json()).data;
    const sectionsResponse = await fetch(`${baseUrl}/departments/${testDepartmentId}/sections`, { headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal((await sectionsResponse.json()).data[0].name, "A");

    const departmentUpdate = await fetch(`${baseUrl}/departments/${testDepartmentId}`, {
        method: "PATCH", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({ headName: "Updated Test Head" })
    });
    assert.equal(departmentUpdate.status, 200);

    const email = `api-test-${Date.now()}@example.local`;
    const password = "TestAccount!2345";
    createdUserEmail = email;
    const registerResponse = await fetch(`${baseUrl}/auth/register`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "API Test User", email, password })
    });
    assert.equal(registerResponse.status, 201);
    const registered = await registerResponse.json();
    const userToken = registered.token;
    const testUserId = registered.data.id;
    assert.equal(registered.data.role, "user");
    assert.equal("password_hash" in registered.data, false);

    const duplicateRegistration = await fetch(`${baseUrl}/auth/register`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Duplicate", email, password })
    });
    assert.equal(duplicateRegistration.status, 409);

    const regularLogin = await fetch(`${baseUrl}/auth/login`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password })
    });
    assert.equal(regularLogin.status, 200);

    const meResponse = await fetch(`${baseUrl}/auth/me`, { headers: { authorization: `Bearer ${userToken}` } });
    assert.equal(meResponse.status, 200);
    assert.equal((await meResponse.json()).data.email, email);
    assert.equal((await fetch(`${baseUrl}/users`, { headers: { authorization: `Bearer ${userToken}` } })).status, 403);
    assert.equal((await fetch(`${baseUrl}/departments`, { headers: { authorization: `Bearer ${userToken}` } })).status, 200);

    const timetableWrite = await fetch(`${baseUrl}/timetable`, {
        method: "POST", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({ sectionId: testSection.id, subject: "Test Mathematics", dayOfWeek: 1, startTime: "09:00", endTime: "10:00", room: "Room 1", instructorId: testUserId })
    });
    assert.equal(timetableWrite.status, 201);
    const timetableEntry = (await timetableWrite.json()).data;
    assert.equal(timetableEntry.instructorName, "API Test User");
    const customInstructorName = "Ms. Custom Staff";
    const customInstructorWrite = await fetch(`${baseUrl}/timetable`, {
        method: "POST", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({ sectionId: testSection.id, subject: "Custom Instructor Class", dayOfWeek: 1, startTime: "10:00", endTime: "11:00", instructorName: customInstructorName })
    });
    assert.equal(customInstructorWrite.status, 201);
    assert.equal((await customInstructorWrite.json()).data.instructorName, customInstructorName);
    const invalidInstructorNameWrite = await fetch(`${baseUrl}/timetable`, {
        method: "POST", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({ sectionId: testSection.id, subject: "Invalid Instructor", dayOfWeek: 1, startTime: "11:00", endTime: "12:00", instructorName: "x".repeat(121) })
    });
    assert.equal(invalidInstructorNameWrite.status, 400);
    const timetableList = await fetch(`${baseUrl}/timetable?sectionId=${testSection.id}`, { headers: { authorization: `Bearer ${userToken}` } });
    const timetableRows = (await timetableList.json()).data;
    assert.equal(timetableRows.find(entry => entry.subject === "Test Mathematics").instructorName, "API Test User");
    assert.equal(timetableRows.find(entry => entry.subject === "Custom Instructor Class").instructorName, customInstructorName);

    const leaveWrite = await fetch(`${baseUrl}/staff/leaves`, {
        method: "POST", headers: { authorization: `Bearer ${userToken}`, "content-type": "application/json" },
        body: JSON.stringify({ leaveType: "Casual", startDate: "2026-12-10", endDate: "2026-12-11", reason: "Test leave" })
    });
    assert.equal(leaveWrite.status, 201);
    const leaveRequest = (await leaveWrite.json()).data;
    assert.equal((await fetch(`${baseUrl}/staff/leaves`, { headers: { authorization: `Bearer ${userToken}` } })).status, 200);
    const leaveReview = await fetch(`${baseUrl}/staff/leaves/${leaveRequest.id}`, { method: "PATCH", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" }, body: JSON.stringify({ status: "approved" }) });
    assert.equal(leaveReview.status, 200);
    assert.equal((await fetch(`${baseUrl}/staff/leaves/${leaveRequest.id}`, { method: "PATCH", headers: { authorization: `Bearer ${userToken}`, "content-type": "application/json" }, body: JSON.stringify({ status: "rejected" }) })).status, 403);

    const forbiddenStudentCreate = await fetch(`${baseUrl}/students`, {
        method: "POST", headers: { authorization: `Bearer ${userToken}`, "content-type": "application/json" },
        body: JSON.stringify({ name: "No Access", age: 20, course: "Test" })
    });
    assert.equal(forbiddenStudentCreate.status, 403);

    const today = new Date().toISOString().slice(0, 10);
    const forbiddenAttendance = await fetch(`${baseUrl}/attendance/bulk`, {
        method: "POST", headers: { authorization: `Bearer ${userToken}`, "content-type": "application/json" },
        body: JSON.stringify({ date: today, records: [{ studentId: 1, status: "present" }] })
    });
    assert.equal(forbiddenAttendance.status, 403);

    const promoteResponse = await fetch(`${baseUrl}/users/${registered.data.id}`, {
        method: "PATCH", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({ role: "admin" })
    });
    assert.equal(promoteResponse.status, 200);
    assert.equal((await promoteResponse.json()).data.role, "admin");

    const adminUsersResponse = await fetch(`${baseUrl}/users`, { headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(adminUsersResponse.status, 200);
    assert.ok((await adminUsersResponse.json()).data.some(user => user.email === email));

    const selfDemotion = await fetch(`${baseUrl}/users/${adminLogin.data.id}`, {
        method: "PATCH", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({ role: "user" })
    });
    assert.equal(selfDemotion.status, 409);

    const invalidPasswordLogin = await fetch(`${baseUrl}/auth/login`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password: "wrong password" })
    });
    assert.equal(invalidPasswordLogin.status, 401);

    const studentStamp = Date.now();
    const studentPayload = suffix => ({
        name: `API Test Student ${suffix}`,
        admissionNo: `TEST-${studentStamp}-${suffix}`,
        rollNo: `26TST${suffix}`,
        departmentId: testDepartmentId,
        sectionId: testSection.id,
        dateOfBirth: "2004-06-15",
        gender: "prefer_not_to_say",
        bloodGroup: "O+",
        email: `student-${studentStamp}-${suffix}@example.local`,
        phone: "555-0100",
        address: "College Road",
        permanentAddress: "Home Street",
        guardianName: "Test Guardian",
        guardianPhone: "555-0101",
        emergencyContact: "555-0199",
        yearOfStudy: 2,
        semester: 3,
        enrolledOn: "2025-06-01",
        course: "Computer Science"
    });
    const createdResponse = await fetch(`${baseUrl}/students`, {
        method: "POST", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify(studentPayload("one"))
    });
    assert.equal(createdResponse.status, 201);
    const created = (await createdResponse.json()).data;
    if (created.id) createdStudentIds.push(created.id);
    assert.ok(created.id);
    assert.equal(created.departmentName, departmentName);
    assert.equal(created.sectionName, "A");
    assert.equal(created.admissionNo, `TEST-${studentStamp}-ONE`);
    assert.equal(created.guardianName, "Test Guardian");
    assert.equal(created.rollNo, "26TSTONE");
    assert.equal(created.bloodGroup, "O+");
    assert.equal(created.permanentAddress, "Home Street");
    assert.equal(created.emergencyContact, "555-0199");
    assert.equal(created.attendancePercentage, null);

    const importResponse = await fetch(`${baseUrl}/students/import`, {
        method: "POST", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({ students: [{ name: "Imported API Student", admissionNo: `IMPORT-${studentStamp}`, departmentId: testDepartmentId, sectionId: testSection.id, age: 20, course: "Computer Science" }] })
    });
    assert.equal(importResponse.status, 201);
    const importResult = await importResponse.json();
    assert.equal(importResult.importedCount, 1);
    const [importedRows] = await pool.execute("SELECT id FROM students WHERE admission_no = ?", [`IMPORT-${studentStamp}`]);
    createdStudentIds.push(importedRows[0].id);

    const secondResponse = await fetch(`${baseUrl}/students`, {
        method: "POST", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify(studentPayload("two"))
    });
    assert.equal(secondResponse.status, 201);
    const second = (await secondResponse.json()).data;
    assert.equal(second.dateOfBirth, "2004-06-15");
    createdStudentIds.push(second.id);

    const filteredStudents = await fetch(`${baseUrl}/students?departmentId=${testDepartmentId}&status=active`, { headers: { authorization: `Bearer ${userToken}` } });
    assert.equal(filteredStudents.status, 200);
    assert.equal((await filteredStudents.json()).data.length, 3);

    const duplicateIdResponse = await fetch(`${baseUrl}/students/${created.id}`, {
        method: "PUT", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({ id: second.id })
    });
    assert.equal(duplicateIdResponse.status, 409);

    const newId = second.id + 1;
    createdStudentIds.push(newId);
    const rekeyedResponse = await fetch(`${baseUrl}/students/${created.id}`, {
        method: "PUT", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({ id: newId })
    });
    assert.equal(rekeyedResponse.status, 200);

    const fetchedResponse = await fetch(`${baseUrl}/students/${newId}`, { headers: { authorization: `Bearer ${userToken}` } });
    assert.equal(fetchedResponse.status, 200);
    assert.equal((await fetchedResponse.json()).data.id, newId);

    const listResponse = await fetch(`${baseUrl}/students`, { headers: { authorization: `Bearer ${userToken}` } });
    assert.equal(listResponse.status, 200);
    assert.ok((await listResponse.json()).data.some(student => student.id === newId));

    const emptyUpdateResponse = await fetch(`${baseUrl}/students/${newId}`, {
        method: "PUT", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" }, body: "{}"
    });
    assert.equal(emptyUpdateResponse.status, 400);

    const updatedResponse = await fetch(`${baseUrl}/students/${newId}`, {
        method: "PUT", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({ name: "Updated API test", age: 22, course: "Python" })
    });
    assert.equal(updatedResponse.status, 200);
    assert.equal((await updatedResponse.json()).data.name, "Updated API test");

    const invalidIdResponse = await fetch(`${baseUrl}/students/not-an-id`, { headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(invalidIdResponse.status, 400);

    const attendanceWrite = await fetch(`${baseUrl}/attendance/bulk`, {
        method: "POST", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({ date: today, records: [{ studentId: newId, status: "present" }, { studentId: second.id, status: "late" }] })
    });
    assert.equal(attendanceWrite.status, 200);
    assert.equal((await attendanceWrite.json()).count, 2);
    const attendanceListResponse = await fetch(`${baseUrl}/attendance?date=${today}&departmentId=${testDepartmentId}`, { headers: { authorization: `Bearer ${userToken}` } });
    assert.equal(attendanceListResponse.status, 200);
    const attendanceList = (await attendanceListResponse.json()).data;
    assert.equal(attendanceList.length, 3);
    const lateRecord = attendanceList.find(record => record.studentId === second.id);
    const attendanceUpdate = await fetch(`${baseUrl}/attendance/${lateRecord.attendanceId}`, {
        method: "PATCH", headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
        body: JSON.stringify({ status: "absent", remarks: "Test absence" })
    });
    assert.equal(attendanceUpdate.status, 200);
    const attendanceSummaryResponse = await fetch(`${baseUrl}/attendance/summary?date=${today}&departmentId=${testDepartmentId}`, { headers: { authorization: `Bearer ${userToken}` } });
    const attendanceSummary = (await attendanceSummaryResponse.json()).data;
    assert.equal(attendanceSummary.total, 2);
    assert.equal(attendanceSummary.present, 1);
    assert.equal(attendanceSummary.absent, 1);
    assert.equal(attendanceSummary.attendanceRate, 50);
    const overallStudent = await fetch(`${baseUrl}/students/${newId}`, { headers: { authorization: `Bearer ${adminToken}` } });
    const overallStudentData = (await overallStudent.json()).data;
    assert.equal(Number(overallStudentData.attendancePercentage), 100);
    assert.equal(Number(overallStudentData.attendanceDays), 1);
    const absentStudent = await fetch(`${baseUrl}/students/${second.id}`, { headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(Number((await absentStudent.json()).data.attendancePercentage), 0);
    const lowAttendanceResponse = await fetch(`${baseUrl}/reports/attendance-low?threshold=75&from=${today}&to=${today}&departmentId=${testDepartmentId}`, { headers: { authorization: `Bearer ${userToken}` } });
    assert.equal(lowAttendanceResponse.status, 200);
    assert.ok((await lowAttendanceResponse.json()).data.some(record => record.studentId === second.id));
    const attendanceHistory = await fetch(`${baseUrl}/attendance/student/${newId}`, { headers: { authorization: `Bearer ${userToken}` } });
    assert.equal((await attendanceHistory.json()).data.length, 1);
    const attendanceDelete = await fetch(`${baseUrl}/attendance/${lateRecord.attendanceId}`, { method: "DELETE", headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(attendanceDelete.status, 200);

    const deletedResponse = await fetch(`${baseUrl}/students/${newId}`, { method: "DELETE", headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(deletedResponse.status, 200);
    const archivedStudent = await fetch(`${baseUrl}/students/${newId}`, { headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(archivedStudent.status, 200);
    assert.equal((await archivedStudent.json()).data.status, "withdrawn");
    const retainedHistory = await fetch(`${baseUrl}/attendance/student/${newId}`, { headers: { authorization: `Bearer ${userToken}` } });
    assert.equal((await retainedHistory.json()).data.length, 1);
    assert.equal((await fetch(`${baseUrl}/students/${second.id}`, { method: "DELETE", headers: { authorization: `Bearer ${adminToken}` } })).status, 200);
    assert.equal((await fetch(`${baseUrl}/students/4294967295`, { method: "DELETE", headers: { authorization: `Bearer ${adminToken}` } })).status, 404);
    await new Promise(resolve => setTimeout(resolve, 100));
    const auditResponse = await fetch(`${baseUrl}/audit-logs?limit=100`, { headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(auditResponse.status, 200);
    const auditRecords = (await auditResponse.json()).data;
    assert.ok(auditRecords.some(record => record.resource === "students" && record.action === "POST" && Boolean(record.resourceId)));
    assert.ok(auditRecords.some(record => record.resource === "attendance" && record.action === "POST"));

    const newPassword = "NewTestPassword!2345";
    const passwordChange = await fetch(`${baseUrl}/auth/change-password`, {
        method: "POST", headers: { authorization: `Bearer ${userToken}`, "content-type": "application/json" },
        body: JSON.stringify({ currentPassword: password, newPassword })
    });
    assert.equal(passwordChange.status, 200);
    assert.equal((await fetch(`${baseUrl}/auth/me`, { headers: { authorization: `Bearer ${userToken}` } })).status, 401);
    const newLogin = await fetch(`${baseUrl}/auth/login`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password: newPassword })
    });
    assert.equal(newLogin.status, 200);

    const deactivateResponse = await fetch(`${baseUrl}/users/${registered.data.id}`, {
        method: "DELETE", headers: { authorization: `Bearer ${adminToken}` }
    });
    assert.equal(deactivateResponse.status, 200);
    assert.equal((await fetch(`${baseUrl}/auth/me`, { headers: { authorization: `Bearer ${userToken}` } })).status, 401);

    const unknownRoute = await fetch(`${baseUrl}/not-a-route`);
    assert.equal(unknownRoute.status, 404);
});
