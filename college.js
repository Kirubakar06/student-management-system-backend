const express = require("express");

const MAX_ID = 4294967295;
const ATTENDANCE_STATUSES = new Set(["present", "absent", "late", "excused"]);
const STUDENT_STATUSES = new Set(["active", "graduated", "suspended", "withdrawn"]);

function positiveId(value) {
    if (!/^\d+$/.test(String(value))) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 && id <= MAX_ID ? id : null;
}

function validDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function ageFromDate(value) {
    const birth = new Date(`${value}T00:00:00.000Z`);
    const now = new Date();
    let age = now.getUTCFullYear() - birth.getUTCFullYear();
    if (now.getUTCMonth() < birth.getUTCMonth() || (now.getUTCMonth() === birth.getUTCMonth() && now.getUTCDate() < birth.getUTCDate())) age--;
    return age;
}

function validateStudent(body, { partial = false } = {}) {
    if (!body || typeof body !== "object" || Array.isArray(body)) return "Request body must be a JSON object";
    const fields = ["id", "name", "admissionNo", "rollNo", "departmentId", "sectionId", "dateOfBirth", "gender", "bloodGroup", "email", "phone", "address", "permanentAddress", "guardianName", "guardianPhone", "emergencyContact", "yearOfStudy", "semester", "enrolledOn", "age", "heightCm", "weightKg", "course", "transportMode", "status"];
    const unknown = Object.keys(body).filter(key => !fields.includes(key));
    if (unknown.length) return `Unexpected field(s): ${unknown.join(", ")}`;
    if (partial && !Object.keys(body).length) return "At least one student field is required";
    if (!partial) {
        for (const required of ["name", "admissionNo", "departmentId", "course"]) {
            if (body[required] === undefined) return `${required} is required`;
        }
        if (body.age === undefined && (typeof body.dateOfBirth !== "string" || !body.dateOfBirth)) return "Provide age or a valid dateOfBirth";
    }
    const textLimits = { name: 120, admissionNo: 40, rollNo: 40, gender: 30, email: 254, phone: 30, address: 500, permanentAddress: 500, guardianName: 120, guardianPhone: 30, emergencyContact: 30, course: 120 };
    for (const [field, max] of Object.entries(textLimits)) {
        if (body[field] === undefined || body[field] === null || body[field] === "") continue;
        if (typeof body[field] !== "string" || body[field].trim().length > max) return `${field} must be text with at most ${max} characters`;
        if (["name", "admissionNo", "course"].includes(field) && !body[field].trim()) return `${field} cannot be empty`;
    }
    if (body.admissionNo !== undefined && !/^[A-Za-z0-9._/-]{1,40}$/.test(body.admissionNo.trim())) return "admissionNo may contain letters, numbers, dot, underscore, slash, or hyphen";
    if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim())) return "email must be valid";
    if (body.bloodGroup !== undefined && body.bloodGroup !== null && body.bloodGroup !== "" && !["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-", "unknown"].includes(body.bloodGroup)) return "bloodGroup must be a valid blood group or unknown";
    if (body.departmentId !== undefined && !positiveId(body.departmentId)) return "departmentId must be a positive integer";
    if (body.sectionId !== undefined && body.sectionId !== null && body.sectionId !== "" && !positiveId(body.sectionId)) return "sectionId must be a positive integer";
    if (body.id !== undefined && !positiveId(body.id)) return "id must be a positive integer";
    if (body.age !== undefined && (!Number.isInteger(body.age) || body.age < 1 || body.age > 120)) return "age must be an integer between 1 and 120";
    if (body.heightCm !== undefined && body.heightCm !== null && body.heightCm !== "" && (!Number.isFinite(body.heightCm) || body.heightCm < 30 || body.heightCm > 250)) return "heightCm must be a number from 30 to 250 centimeters";
    if (body.weightKg !== undefined && body.weightKg !== null && body.weightKg !== "" && (!Number.isFinite(body.weightKg) || body.weightKg < 1 || body.weightKg > 300)) return "weightKg must be a number from 1 to 300 kilograms";
    if (body.dateOfBirth !== undefined && body.dateOfBirth !== null && body.dateOfBirth !== "") {
        if (!validDate(body.dateOfBirth) || ageFromDate(body.dateOfBirth) < 1 || ageFromDate(body.dateOfBirth) > 120) return "dateOfBirth must be a valid date for an age between 1 and 120";
    }
    if (body.enrolledOn !== undefined && body.enrolledOn !== null && body.enrolledOn !== "" && !validDate(body.enrolledOn)) return "enrolledOn must use YYYY-MM-DD format";
    if (body.yearOfStudy !== undefined && body.yearOfStudy !== null && body.yearOfStudy !== "" && (!Number.isInteger(body.yearOfStudy) || body.yearOfStudy < 1 || body.yearOfStudy > 8)) return "yearOfStudy must be an integer from 1 to 8";
    if (body.semester !== undefined && body.semester !== null && body.semester !== "" && (!Number.isInteger(body.semester) || body.semester < 1 || body.semester > 16)) return "semester must be an integer from 1 to 16";
    if (body.status !== undefined && !STUDENT_STATUSES.has(body.status)) return "status must be active, graduated, suspended, or withdrawn";
    if (body.transportMode !== undefined && body.transportMode !== null && body.transportMode !== "" && !["hostel", "day_scholar", "college_bus"].includes(body.transportMode)) return "transportMode must be hostel, day_scholar, or college_bus";
    return null;
}

function studentValues(body, partial = false) {
    const values = {};
    const mapping = {
        name: ["name", value => value.trim()],
        admissionNo: ["admission_no", value => value.trim().toUpperCase()],
        rollNo: ["roll_no", value => value ? value.trim().toUpperCase() : null],
        departmentId: ["department_id", value => value],
        sectionId: ["section_id", value => value || null],
        dateOfBirth: ["date_of_birth", value => value || null],
        gender: ["gender", value => value || null],
        bloodGroup: ["blood_group", value => value || null],
        email: ["email", value => value ? value.trim().toLowerCase() : null],
        phone: ["phone", value => value ? value.trim() : null],
        address: ["address", value => value ? value.trim() : null],
        permanentAddress: ["permanent_address", value => value ? value.trim() : null],
        guardianName: ["guardian_name", value => value ? value.trim() : null],
        guardianPhone: ["guardian_phone", value => value ? value.trim() : null],
        emergencyContact: ["emergency_contact", value => value ? value.trim() : null],
        yearOfStudy: ["year_of_study", value => value || null],
        semester: ["semester", value => value || null],
        enrolledOn: ["enrolled_on", value => value || null],
        course: ["course", value => value.trim()],
        transportMode: ["transport_mode", value => value || null],
        heightCm: ["height_cm", value => value === "" ? null : value],
        weightKg: ["weight_kg", value => value === "" ? null : value],
        status: ["status", value => value]
    };
    for (const [key, [column, convert]] of Object.entries(mapping)) {
        if (body[key] !== undefined) values[column] = convert(body[key]);
        else if (!partial) values[column] = key === "status" ? "active" : null;
    }
    if (body.dateOfBirth) values.age = ageFromDate(body.dateOfBirth);
    else if (body.age !== undefined) values.age = body.age;
    else if (!partial) values.age = null;
    return values;
}

async function ensureCollegeDatabase(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS departments (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            code VARCHAR(12) NOT NULL UNIQUE,
            name VARCHAR(120) NOT NULL UNIQUE,
            description VARCHAR(500) NULL,
            head_name VARCHAR(120) NULL,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB
    `);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS sections (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            department_id INT UNSIGNED NOT NULL,
            name VARCHAR(40) NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uq_sections_department_name (department_id, name),
            CONSTRAINT fk_sections_department FOREIGN KEY (department_id) REFERENCES departments(id) ON UPDATE CASCADE ON DELETE RESTRICT
        ) ENGINE=InnoDB
    `);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS students (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(120) NOT NULL,
            age TINYINT UNSIGNED NOT NULL,
            course VARCHAR(120) NOT NULL,
            department_id INT UNSIGNED NULL,
            admission_no VARCHAR(40) NULL,
            date_of_birth DATE NULL,
            gender VARCHAR(30) NULL,
            email VARCHAR(254) NULL,
            phone VARCHAR(30) NULL,
            address VARCHAR(500) NULL,
            guardian_name VARCHAR(120) NULL,
            guardian_phone VARCHAR(30) NULL,
            year_of_study TINYINT UNSIGNED NULL,
            semester TINYINT UNSIGNED NULL,
            enrolled_on DATE NULL,
            status ENUM('active', 'graduated', 'suspended', 'withdrawn') NOT NULL DEFAULT 'active',
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            CONSTRAINT chk_students_age CHECK (age BETWEEN 1 AND 120)
        ) ENGINE=InnoDB
    `);

    const studentColumns = {
        department_id: "INT UNSIGNED NULL",
        section_id: "INT UNSIGNED NULL",
        admission_no: "VARCHAR(40) NULL",
        roll_no: "VARCHAR(40) NULL",
        date_of_birth: "DATE NULL",
        gender: "VARCHAR(30) NULL",
        blood_group: "VARCHAR(10) NULL",
        email: "VARCHAR(254) NULL",
        phone: "VARCHAR(30) NULL",
        address: "VARCHAR(500) NULL",
        permanent_address: "VARCHAR(500) NULL",
        guardian_name: "VARCHAR(120) NULL",
        guardian_phone: "VARCHAR(30) NULL",
        emergency_contact: "VARCHAR(30) NULL",
        year_of_study: "TINYINT UNSIGNED NULL",
        semester: "TINYINT UNSIGNED NULL",
        enrolled_on: "DATE NULL",
        height_cm: "DECIMAL(5,2) NULL",
        weight_kg: "DECIMAL(5,2) NULL",
        photo_data: "MEDIUMBLOB NULL",
        photo_mime: "VARCHAR(30) NULL",
        status: "ENUM('active', 'graduated', 'suspended', 'withdrawn') NOT NULL DEFAULT 'active'",
        transport_mode: "ENUM('hostel', 'day_scholar', 'college_bus') NULL"
    };
    for (const [column, definition] of Object.entries(studentColumns)) {
        const [found] = await pool.execute(
            "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'students' AND COLUMN_NAME = ?",
            [column]
        );
        if (!found.length) {
            try { await pool.query(`ALTER TABLE students ADD COLUMN ${column} ${definition}`); }
            catch (error) { if (error.code !== "ER_DUP_FIELDNAME") throw error; }
        }
    }
    await pool.execute(
        "INSERT INTO departments (code, name, description) VALUES ('GEN', 'General', 'Default department for existing student records') ON DUPLICATE KEY UPDATE code = VALUES(code)"
    );
    const defaultDepartments = [
        ["CSE", "Computer Science and Engineering"], ["IT", "Information Technology"],
        ["EEE", "Electrical and Electronics Engineering"], ["ECE", "Electronics and Communication Engineering"],
        ["MECH", "Mechanical Engineering"], ["CIVIL", "Civil Engineering"],
        ["AIDS", "Artificial Intelligence and Data Science"], ["AIML", "Artificial Intelligence and Machine Learning"],
        ["CSBS", "Computer Science and Business Systems"], ["MED", "Medical Engineering"], ["MBA", "Master of Business Administration"]
    ];
    for (const [code, name] of defaultDepartments) {
        await pool.execute("INSERT INTO departments (code, name) VALUES (?, ?) ON DUPLICATE KEY UPDATE code = VALUES(code)", [code, name]);
        const [departmentRows] = await pool.execute("SELECT id FROM departments WHERE code = ?", [code]);
        for (const sectionName of ["A", "B", "C"]) {
            await pool.execute("INSERT INTO sections (department_id, name) VALUES (?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name)", [departmentRows[0].id, sectionName]);
        }
    }
    const [generalRows] = await pool.execute("SELECT id FROM departments WHERE code = 'GEN' LIMIT 1");
    const generalDepartmentId = generalRows[0].id;
    await pool.execute("UPDATE students SET department_id = ? WHERE department_id IS NULL", [generalDepartmentId]);
    await pool.query("UPDATE students SET admission_no = CONCAT('LEGACY-', id) WHERE admission_no IS NULL OR admission_no = ''");
    await pool.query("ALTER TABLE students MODIFY department_id INT UNSIGNED NOT NULL, MODIFY admission_no VARCHAR(40) NOT NULL");
    const [sectionForeignKeys] = await pool.execute("SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'students' AND COLUMN_NAME = 'section_id' AND REFERENCED_TABLE_NAME = 'sections'");
    if (!sectionForeignKeys.length) {
        try { await pool.query("ALTER TABLE students ADD CONSTRAINT fk_students_section FOREIGN KEY (section_id) REFERENCES sections(id) ON UPDATE CASCADE ON DELETE SET NULL"); }
        catch (error) { if (error.code !== "ER_FK_DUP_NAME") throw error; }
    }

    const [studentIndexes] = await pool.execute("SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'students'");
    const indexNames = new Set(studentIndexes.map(row => row.INDEX_NAME));
    const createIndex = async (name, sql) => {
        if (indexNames.has(name)) return;
        try { await pool.query(sql); }
        catch (error) { if (error.code !== "ER_DUP_KEYNAME") throw error; }
    };
    await createIndex("uq_students_admission_no", "CREATE UNIQUE INDEX uq_students_admission_no ON students (admission_no)");
    await createIndex("uq_students_roll_no", "CREATE UNIQUE INDEX uq_students_roll_no ON students (roll_no)");
    await createIndex("uq_students_email", "CREATE UNIQUE INDEX uq_students_email ON students (email)");
    await createIndex("idx_students_department", "CREATE INDEX idx_students_department ON students (department_id)");
    const [foreignKeys] = await pool.execute("SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'students' AND COLUMN_NAME = 'department_id' AND REFERENCED_TABLE_NAME = 'departments'");
    if (!foreignKeys.length) {
        try { await pool.query("ALTER TABLE students ADD CONSTRAINT fk_students_department FOREIGN KEY (department_id) REFERENCES departments(id) ON UPDATE CASCADE ON DELETE RESTRICT"); }
        catch (error) { if (error.code !== "ER_FK_DUP_NAME") throw error; }
    }

    await pool.query(`
        CREATE TABLE IF NOT EXISTS attendance_records (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            student_id INT UNSIGNED NOT NULL,
            attendance_date DATE NOT NULL,
            status ENUM('present', 'absent', 'late', 'excused') NOT NULL,
            remarks VARCHAR(500) NULL,
            marked_by_user_id INT UNSIGNED NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY uq_attendance_student_date (student_id, attendance_date),
            KEY idx_attendance_date_status (attendance_date, status),
            CONSTRAINT fk_attendance_student FOREIGN KEY (student_id) REFERENCES students(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            CONSTRAINT fk_attendance_marker FOREIGN KEY (marked_by_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT
        ) ENGINE=InnoDB
    `);
}

function createCollegeRouter(pool, authenticate, requireAdmin) {
    const router = express.Router();
    router.use((req, res, next) => {
        if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
            let responseResourceId = null;
            const originalJson = res.json.bind(res);
            res.json = body => {
                if (body?.data?.id !== undefined) responseResourceId = String(body.data.id);
                if (Array.isArray(body?.importedIds)) responseResourceId = body.importedIds.map(String).join(",").slice(0, 80);
                return originalJson(body);
            };
            res.once("finish", () => {
                if (!req.user || res.statusCode >= 400) return;
                const route = req.route?.path || req.path;
                const resource = route.split("/").filter(Boolean)[0] || "college";
                let ids = req.body?.records?.map(record => record.studentId) || (req.body?.students && responseResourceId ? responseResourceId.split(",") : []);
                if (!ids.length) ids = [req.params?.id || responseResourceId || null];
                for (const resourceId of ids) pool.execute("INSERT INTO audit_logs (actor_user_id, action, resource, resource_id) VALUES (?, ?, ?, ?)", [req.user.id, req.method, resource, resourceId === null ? null : String(resourceId)]).catch(error => console.error("Could not record audit event:", error.message));
            });
        }
        next();
    });
    const studentSelect = `SELECT s.id, s.name, s.admission_no AS admissionNo, s.roll_no AS rollNo, s.department_id AS departmentId, s.section_id AS sectionId, sec.name AS sectionName,
        d.code AS departmentCode, d.name AS departmentName, s.date_of_birth AS dateOfBirth, s.gender, s.blood_group AS bloodGroup,
        s.email, s.phone, s.address, s.permanent_address AS permanentAddress, s.guardian_name AS guardianName, s.guardian_phone AS guardianPhone, s.emergency_contact AS emergencyContact,
        s.year_of_study AS yearOfStudy, s.semester, s.enrolled_on AS enrolledOn, s.age, CAST(s.height_cm AS DOUBLE) AS heightCm, CAST(s.weight_kg AS DOUBLE) AS weightKg, s.course, s.transport_mode AS transportMode, s.status,
        COALESCE(attendance_totals.attendanceDays, 0) AS attendanceDays,
        COALESCE(attendance_totals.attendedDays, 0) AS attendedDays,
        CASE WHEN attendance_totals.attendanceDays > 0 THEN ROUND(100 * attendance_totals.attendedDays / attendance_totals.attendanceDays, 1) ELSE NULL END AS attendancePercentage,
        s.created_at AS createdAt
        FROM students s JOIN departments d ON d.id = s.department_id LEFT JOIN sections sec ON sec.id = s.section_id
        LEFT JOIN (
            SELECT student_id,
                COUNT(CASE WHEN status <> 'excused' THEN 1 END) AS attendanceDays,
                COALESCE(SUM(status IN ('present', 'late')), 0) AS attendedDays
            FROM attendance_records GROUP BY student_id
        ) attendance_totals ON attendance_totals.student_id = s.id`;

    router.get("/departments", authenticate, async (req, res, next) => {
        try {
            const includeInactive = req.user.role === "admin" && req.query.includeInactive === "true";
            const where = includeInactive ? "" : "WHERE d.is_active = 1";
            const [rows] = await pool.query(`
                SELECT d.id, d.code, d.name, d.description, d.head_name AS headName, d.is_active AS isActive,
                    COUNT(CASE WHEN s.status = 'active' THEN 1 END) AS activeStudentCount
                FROM departments d LEFT JOIN students s ON s.department_id = d.id
                ${where} GROUP BY d.id ORDER BY d.name
            `);
            res.status(200).json({ data: rows.map(row => ({ ...row, isActive: Boolean(row.isActive), activeStudentCount: Number(row.activeStudentCount) })) });
        } catch (error) { next(error); }
    });

    router.get("/departments/:id/sections", authenticate, async (req, res, next) => {
        const departmentId = positiveId(req.params.id);
        if (!departmentId) return res.status(400).json({ message: "Invalid department ID" });
        try {
            const [department] = await pool.execute("SELECT id FROM departments WHERE id = ?", [departmentId]);
            if (!department.length) return res.status(404).json({ message: "Department not found" });
            const [rows] = await pool.execute("SELECT id, department_id AS departmentId, name FROM sections WHERE department_id = ? ORDER BY name", [departmentId]);
            res.status(200).json({ data: rows });
        } catch (error) { next(error); }
    });

    router.post("/departments/:id/sections", authenticate, requireAdmin, async (req, res, next) => {
        const departmentId = positiveId(req.params.id);
        if (!departmentId) return res.status(400).json({ message: "Invalid department ID" });
        const body = req.body;
        if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => key !== "name")) return res.status(400).json({ message: "Provide only a section name" });
        if (typeof body.name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9 -]{0,39}$/.test(body.name.trim())) return res.status(400).json({ message: "Section name must be 1–40 letters, numbers, spaces, or hyphens" });
        try {
            const [departments] = await pool.execute("SELECT id FROM departments WHERE id = ? AND is_active = 1", [departmentId]);
            if (!departments.length) return res.status(404).json({ message: "Active department not found" });
            const [result] = await pool.execute("INSERT INTO sections (department_id, name) VALUES (?, ?)", [departmentId, body.name.trim().toUpperCase()]);
            res.status(201).json({ message: "Section created", data: { id: result.insertId, departmentId, name: body.name.trim().toUpperCase() } });
        } catch (error) {
            if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "That section already exists in this department" });
            next(error);
        }
    });

    router.post("/departments", authenticate, requireAdmin, async (req, res, next) => {
        const body = req.body;
        if (!body || typeof body !== "object" || Array.isArray(body)) return res.status(400).json({ message: "Request body must be a JSON object" });
        const extra = Object.keys(body).filter(key => !["code", "name", "description", "headName"].includes(key));
        if (extra.length) return res.status(400).json({ message: `Unexpected field(s): ${extra.join(", ")}` });
        if (typeof body.code !== "string" || !/^[A-Za-z0-9-]{2,12}$/.test(body.code.trim())) return res.status(400).json({ message: "code must be 2–12 letters, numbers, or hyphens" });
        if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 120) return res.status(400).json({ message: "name is required and must be at most 120 characters" });
        if (body.description !== undefined && (typeof body.description !== "string" || body.description.length > 500)) return res.status(400).json({ message: "description must be at most 500 characters" });
        if (body.headName !== undefined && (typeof body.headName !== "string" || body.headName.length > 120)) return res.status(400).json({ message: "headName must be at most 120 characters" });
        try {
            const [result] = await pool.execute("INSERT INTO departments (code, name, description, head_name) VALUES (?, ?, ?, ?)", [body.code.trim().toUpperCase(), body.name.trim(), body.description?.trim() || null, body.headName?.trim() || null]);
            const [rows] = await pool.execute("SELECT id, code, name, description, head_name AS headName, is_active AS isActive FROM departments WHERE id = ?", [result.insertId]);
            res.status(201).json({ message: "Department created", data: { ...rows[0], isActive: Boolean(rows[0].isActive) } });
        } catch (error) {
            if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "Department code or name already exists" });
            next(error);
        }
    });

    router.patch("/departments/:id", authenticate, requireAdmin, async (req, res, next) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ message: "Invalid department ID" });
        const body = req.body;
        if (!body || typeof body !== "object" || Array.isArray(body)) return res.status(400).json({ message: "Request body must be a JSON object" });
        const allowed = ["code", "name", "description", "headName", "isActive"];
        const extra = Object.keys(body).filter(key => !allowed.includes(key));
        if (extra.length) return res.status(400).json({ message: `Unexpected field(s): ${extra.join(", ")}` });
        if (!Object.keys(body).length) return res.status(400).json({ message: "At least one department field is required" });
        if (body.code !== undefined && (typeof body.code !== "string" || !/^[A-Za-z0-9-]{2,12}$/.test(body.code.trim()))) return res.status(400).json({ message: "code must be 2–12 letters, numbers, or hyphens" });
        if (body.name !== undefined && (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 120)) return res.status(400).json({ message: "name is required and must be at most 120 characters" });
        if (body.description !== undefined && body.description !== null && (typeof body.description !== "string" || body.description.length > 500)) return res.status(400).json({ message: "description must be at most 500 characters" });
        if (body.headName !== undefined && body.headName !== null && (typeof body.headName !== "string" || body.headName.length > 120)) return res.status(400).json({ message: "headName must be at most 120 characters" });
        if (body.isActive !== undefined && typeof body.isActive !== "boolean") return res.status(400).json({ message: "isActive must be a boolean" });
        const columns = { code: "code", name: "name", description: "description", headName: "head_name", isActive: "is_active" };
        const setters = [];
        const values = [];
        for (const key of allowed) if (body[key] !== undefined) {
            setters.push(`${columns[key]} = ?`);
            const value = body[key];
            values.push(key === "code" ? value.trim().toUpperCase() : key === "name" ? value.trim() : key === "description" || key === "headName" ? (value?.trim() || null) : (value ? 1 : 0));
        }
        try {
            const [result] = await pool.execute(`UPDATE departments SET ${setters.join(", ")} WHERE id = ?`, [...values, id]);
            if (!result.affectedRows) {
                const [exists] = await pool.execute("SELECT id FROM departments WHERE id = ?", [id]);
                if (!exists.length) return res.status(404).json({ message: "Department not found" });
            }
            const [rows] = await pool.execute("SELECT id, code, name, description, head_name AS headName, is_active AS isActive FROM departments WHERE id = ?", [id]);
            res.status(200).json({ message: "Department updated", data: { ...rows[0], isActive: Boolean(rows[0].isActive) } });
        } catch (error) {
            if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "Department code or name already exists" });
            next(error);
        }
    });

    router.delete("/departments/:id", authenticate, requireAdmin, async (req, res, next) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ message: "Invalid department ID" });
        try {
            const [result] = await pool.execute("UPDATE departments SET is_active = 0 WHERE id = ?", [id]);
            if (!result.affectedRows) return res.status(404).json({ message: "Department not found" });
            res.status(200).json({ message: "Department deactivated. Existing student records are retained." });
        } catch (error) { next(error); }
    });

    router.get("/students", authenticate, async (req, res, next) => {
        const where = [];
        const values = [];
        if (req.query.departmentId !== undefined) {
            const departmentId = positiveId(req.query.departmentId);
            if (!departmentId) return res.status(400).json({ message: "Invalid departmentId" });
            where.push("s.department_id = ?"); values.push(departmentId);
        }
        if (req.query.status !== undefined) {
            if (!STUDENT_STATUSES.has(req.query.status)) return res.status(400).json({ message: "Invalid student status" });
            where.push("s.status = ?"); values.push(req.query.status);
        }
        if (req.query.search) {
            const search = `%${String(req.query.search).slice(0, 100)}%`;
            where.push("(s.name LIKE ? OR s.admission_no LIKE ? OR s.email LIKE ? OR s.course LIKE ?)"); values.push(search, search, search, search);
        }
        try {
            const [rows] = await pool.execute(`${studentSelect} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY s.name, s.id`, values);
            res.status(200).json({ message: "Students retrieved successfully", data: rows });
        } catch (error) { next(error); }
    });

    router.get("/students/:id", authenticate, async (req, res, next) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ message: "Invalid student ID" });
        try {
            const [rows] = await pool.execute(`${studentSelect} WHERE s.id = ?`, [id]);
            if (!rows.length) return res.status(404).json({ message: "Student not found" });
            res.status(200).json({ message: "Student found", data: rows[0] });
        } catch (error) { next(error); }
    });

    router.get("/students/:id/photo", authenticate, async (req, res, next) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ message: "Invalid student ID" });
        try {
            const [rows] = await pool.execute("SELECT photo_data AS photoData, photo_mime AS photoMime FROM students WHERE id = ?", [id]);
            if (!rows.length) return res.status(404).json({ message: "Student not found" });
            if (!rows[0].photoData) return res.status(404).json({ message: "Student photo not found" });
            res.set("Content-Type", rows[0].photoMime || "image/jpeg");
            res.set("Cache-Control", "private, max-age=300");
            res.send(rows[0].photoData);
        } catch (error) { next(error); }
    });

    router.put("/students/:id/photo", authenticate, requireAdmin, async (req, res, next) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ message: "Invalid student ID" });
        const match = typeof req.body?.photoData === "string" && req.body.photoData.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
        if (!match) return res.status(400).json({ message: "Upload a JPG, PNG, or WebP photo" });
        const image = Buffer.from(match[2], "base64");
        if (!image.length || image.length > 2 * 1024 * 1024) return res.status(400).json({ message: "Student photo must be 2 MB or smaller" });
        try {
            const [result] = await pool.execute("UPDATE students SET photo_data = ?, photo_mime = ? WHERE id = ?", [image, match[1], id]);
            if (!result.affectedRows) return res.status(404).json({ message: "Student not found" });
            res.status(200).json({ message: "Student photo updated successfully" });
        } catch (error) { next(error); }
    });

    router.post("/students/import", authenticate, requireAdmin, async (req, res, next) => {
        if (!req.body || !Array.isArray(req.body.students) || req.body.students.length < 1 || req.body.students.length > 1000) return res.status(400).json({ message: "Upload between 1 and 1000 student rows" });
        const imported = [];
        const errors = [];
        try {
            for (let index = 0; index < req.body.students.length; index++) {
                const student = req.body.students[index];
                const validationError = validateStudent(student);
                if (validationError) { errors.push({ row: index + 2, message: validationError }); continue; }
                const values = studentValues(student);
                const [departments] = await pool.execute("SELECT id FROM departments WHERE id = ? AND is_active = 1", [values.department_id]);
                if (!departments.length) { errors.push({ row: index + 2, message: "Choose an active department" }); continue; }
                if (values.section_id) {
                    const [sections] = await pool.execute("SELECT id FROM sections WHERE id = ? AND department_id = ?", [values.section_id, values.department_id]);
                    if (!sections.length) { errors.push({ row: index + 2, message: "Choose a section from the selected department" }); continue; }
                }
                try {
                    const columns = Object.keys(values);
                    const [result] = await pool.execute(`INSERT INTO students (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`, Object.values(values));
                    imported.push(result.insertId);
                } catch (error) {
                    if (error.code !== "ER_DUP_ENTRY") throw error;
                    errors.push({ row: index + 2, message: "Admission number, roll number, or email already belongs to another student" });
                }
            }
            res.status(errors.length ? 200 : 201).json({ message: `Imported ${imported.length} student(s)`, importedCount: imported.length, importedIds: imported, errors });
        } catch (error) { next(error); }
    });

    router.post("/students", authenticate, requireAdmin, async (req, res, next) => {
        const validationError = validateStudent(req.body);
        if (validationError) return res.status(400).json({ message: validationError });
        const values = studentValues(req.body);
        try {
            const [departments] = await pool.execute("SELECT id FROM departments WHERE id = ? AND is_active = 1", [values.department_id]);
            if (!departments.length) return res.status(400).json({ message: "Choose an active department" });
            if (values.section_id) {
                const [sections] = await pool.execute("SELECT id FROM sections WHERE id = ? AND department_id = ?", [values.section_id, values.department_id]);
                if (!sections.length) return res.status(400).json({ message: "Choose a section from the selected department" });
            }
            const columns = Object.keys(values);
            const [result] = await pool.execute(`INSERT INTO students (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`, [...Object.values(values)]);
            const [rows] = await pool.execute(`${studentSelect} WHERE s.id = ?`, [result.insertId]);
            res.status(201).json({ message: "Student added successfully", data: rows[0] });
        } catch (error) {
            if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "Admission number, roll number, or email already belongs to another student" });
            next(error);
        }
    });

    router.put("/students/:id", authenticate, requireAdmin, async (req, res, next) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ message: "Invalid student ID" });
        const validationError = validateStudent(req.body, { partial: true });
        if (validationError) return res.status(400).json({ message: validationError });
        const changes = studentValues(req.body, true);
        try {
            const [existing] = await pool.execute("SELECT id, department_id AS departmentId, section_id AS sectionId FROM students WHERE id = ?", [id]);
            if (!existing.length) return res.status(404).json({ message: "Student not found" });
            if (changes.department_id !== undefined) {
                const [departments] = await pool.execute("SELECT id FROM departments WHERE id = ? AND is_active = 1", [changes.department_id]);
                if (!departments.length) return res.status(400).json({ message: "Choose an active department" });
            }
            const targetDepartmentId = changes.department_id ?? existing[0].departmentId;
            const targetSectionId = changes.section_id === undefined ? existing[0].sectionId : changes.section_id;
            if (targetSectionId) {
                const [sections] = await pool.execute("SELECT id FROM sections WHERE id = ? AND department_id = ?", [targetSectionId, targetDepartmentId]);
                if (!sections.length) return res.status(400).json({ message: "Choose a section from the selected department" });
            }
            const newId = req.body.id;
            if (newId !== undefined && newId !== id) {
                const [duplicates] = await pool.execute("SELECT id FROM students WHERE id = ?", [newId]);
                if (duplicates.length) return res.status(409).json({ message: "Student ID already exists" });
                changes.id = newId;
            }
            const assignments = Object.keys(changes).map(column => `${column} = ?`);
            if (assignments.length) await pool.execute(`UPDATE students SET ${assignments.join(", ")} WHERE id = ?`, [...Object.values(changes), id]);
            const finalId = newId || id;
            const [rows] = await pool.execute(`${studentSelect} WHERE s.id = ?`, [finalId]);
            res.status(200).json({ message: "Student updated successfully", data: rows[0] });
        } catch (error) {
            if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "Admission number, roll number, or email already belongs to another student" });
            next(error);
        }
    });

    router.delete("/students/:id", authenticate, requireAdmin, async (req, res, next) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ message: "Invalid student ID" });
        try {
            const [result] = await pool.execute("UPDATE students SET status = 'withdrawn' WHERE id = ? AND status <> 'withdrawn'", [id]);
            if (!result.affectedRows) {
                const [existing] = await pool.execute(`${studentSelect} WHERE s.id = ?`, [id]);
                if (!existing.length) return res.status(404).json({ message: "Student not found" });
                return res.status(409).json({ message: "Student is already archived" });
            }
            const [rows] = await pool.execute(`${studentSelect} WHERE s.id = ?`, [id]);
            res.status(200).json({ message: "Student archived successfully; attendance history retained", data: rows[0] });
        } catch (error) { next(error); }
    });

    router.get("/attendance/summary", authenticate, async (req, res, next) => {
        const from = req.query.from || req.query.date;
        const to = req.query.to || req.query.date || from;
        if (!from || !validDate(from) || !validDate(to)) return res.status(400).json({ message: "Provide a valid date or from/to dates in YYYY-MM-DD format" });
        const departmentId = req.query.departmentId === undefined ? null : positiveId(req.query.departmentId);
        if (req.query.departmentId !== undefined && !departmentId) return res.status(400).json({ message: "Invalid departmentId" });
        try {
            const [rows] = await pool.execute(`
                SELECT COUNT(*) AS total,
                    SUM(a.status = 'present') AS present,
                    SUM(a.status = 'absent') AS absent,
                    SUM(a.status = 'late') AS late,
                    SUM(a.status = 'excused') AS excused
                FROM attendance_records a JOIN students s ON s.id = a.student_id
                WHERE a.attendance_date BETWEEN ? AND ? AND (? IS NULL OR s.department_id = ?)
            `, [from, to, departmentId, departmentId]);
            const row = rows[0];
            const total = Number(row.total || 0);
            const present = Number(row.present || 0);
            const late = Number(row.late || 0);
            const excused = Number(row.excused || 0);
            const denominator = total - excused;
            res.status(200).json({ data: { from, to, total, present, absent: Number(row.absent || 0), late, excused, attendanceRate: denominator ? Math.round(((present + late) / denominator) * 10000) / 100 : 0 } });
        } catch (error) { next(error); }
    });

    router.get("/attendance/student/:studentId", authenticate, async (req, res, next) => {
        const studentId = positiveId(req.params.studentId);
        if (!studentId) return res.status(400).json({ message: "Invalid student ID" });
        if ((req.query.from && !validDate(req.query.from)) || (req.query.to && !validDate(req.query.to))) return res.status(400).json({ message: "Dates must use YYYY-MM-DD format" });
        try {
            const [rows] = await pool.execute(`
                SELECT a.id, a.student_id AS studentId, a.attendance_date AS attendanceDate, a.status, a.remarks,
                    u.name AS markedBy
                FROM attendance_records a JOIN users u ON u.id = a.marked_by_user_id
                WHERE a.student_id = ? AND (? IS NULL OR a.attendance_date >= ?) AND (? IS NULL OR a.attendance_date <= ?)
                ORDER BY a.attendance_date DESC
            `, [studentId, req.query.from || null, req.query.from || null, req.query.to || null, req.query.to || null]);
            res.status(200).json({ data: rows });
        } catch (error) { next(error); }
    });

    router.get("/attendance", authenticate, async (req, res, next) => {
        const date = req.query.date || new Date().toISOString().slice(0, 10);
        if (!validDate(date)) return res.status(400).json({ message: "date must use YYYY-MM-DD format" });
        const departmentId = req.query.departmentId === undefined ? null : positiveId(req.query.departmentId);
        if (req.query.departmentId !== undefined && !departmentId) return res.status(400).json({ message: "Invalid departmentId" });
        try {
            const [rows] = await pool.execute(`
                SELECT s.id AS studentId, s.name, s.admission_no AS admissionNo,
                    s.department_id AS departmentId, d.name AS departmentName,
                    a.id AS attendanceId, a.attendance_date AS attendanceDate, a.status, a.remarks
                FROM students s JOIN departments d ON d.id = s.department_id
                LEFT JOIN attendance_records a ON a.student_id = s.id AND a.attendance_date = ?
                WHERE s.status = 'active' AND (? IS NULL OR s.department_id = ?)
                ORDER BY d.name, s.name, s.id
            `, [date, departmentId, departmentId]);
            res.status(200).json({ date, data: rows });
        } catch (error) { next(error); }
    });

    const saveAttendanceBatch = async (req, res, next) => {
        const { date, records } = req.body || {};
        if (!validDate(date)) return res.status(400).json({ message: "date must use YYYY-MM-DD format" });
        if (!Array.isArray(records) || records.length < 1 || records.length > 1000) return res.status(400).json({ message: "records must contain between 1 and 1000 attendance entries" });
        const seen = new Set();
        for (const record of records) {
            if (!record || typeof record !== "object" || !positiveId(record.studentId) || !ATTENDANCE_STATUSES.has(record.status)) return res.status(400).json({ message: "Each record needs a valid studentId and status (present, absent, late, or excused)" });
            if (seen.has(record.studentId)) return res.status(400).json({ message: "A student can appear only once per attendance batch" });
            seen.add(record.studentId);
            if (record.remarks !== undefined && record.remarks !== null && (typeof record.remarks !== "string" || record.remarks.length > 500)) return res.status(400).json({ message: "remarks must be at most 500 characters" });
        }
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            const ids = records.map(record => record.studentId);
            const [students] = await connection.query(`SELECT id FROM students WHERE status = 'active' AND id IN (${ids.map(() => "?").join(",")})`, ids);
            if (students.length !== ids.length) {
                await connection.rollback();
                return res.status(400).json({ message: "One or more students do not exist or are not active" });
            }
            for (const record of records) {
                await connection.execute(`
                    INSERT INTO attendance_records (student_id, attendance_date, status, remarks, marked_by_user_id)
                    VALUES (?, ?, ?, ?, ?)
                    ON DUPLICATE KEY UPDATE status = VALUES(status), remarks = VALUES(remarks), marked_by_user_id = VALUES(marked_by_user_id)
                `, [record.studentId, date, record.status, record.remarks?.trim() || null, req.user.id]);
            }
            await connection.commit();
            res.status(200).json({ message: "Attendance saved", date, count: records.length });
        } catch (error) {
            await connection.rollback();
            next(error);
        } finally { connection.release(); }
    };
    router.post("/attendance", authenticate, requireAdmin, saveAttendanceBatch);
    router.post("/attendance/bulk", authenticate, requireAdmin, saveAttendanceBatch);

    router.patch("/attendance/:id", authenticate, requireAdmin, async (req, res, next) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ message: "Invalid attendance ID" });
        const body = req.body;
        if (!body || typeof body !== "object" || Array.isArray(body)) return res.status(400).json({ message: "Request body must be a JSON object" });
        const extra = Object.keys(body).filter(key => !["status", "remarks", "date"].includes(key));
        if (extra.length) return res.status(400).json({ message: `Unexpected field(s): ${extra.join(", ")}` });
        if (!Object.keys(body).length) return res.status(400).json({ message: "Provide status, remarks, or date" });
        if (body.status !== undefined && !ATTENDANCE_STATUSES.has(body.status)) return res.status(400).json({ message: "Invalid attendance status" });
        if (body.date !== undefined && !validDate(body.date)) return res.status(400).json({ message: "date must use YYYY-MM-DD format" });
        if (body.remarks !== undefined && body.remarks !== null && (typeof body.remarks !== "string" || body.remarks.length > 500)) return res.status(400).json({ message: "remarks must be at most 500 characters" });
        const columns = { status: "status", remarks: "remarks", date: "attendance_date" };
        const setters = [];
        const values = [];
        for (const key of Object.keys(body)) { setters.push(`${columns[key]} = ?`); values.push(body[key]?.trim?.() || body[key] || null); }
        try {
            const [result] = await pool.execute(`UPDATE attendance_records SET ${setters.join(", ")} WHERE id = ?`, [...values, id]);
            if (!result.affectedRows) return res.status(404).json({ message: "Attendance record not found" });
            res.status(200).json({ message: "Attendance record updated" });
        } catch (error) {
            if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "Attendance already exists for that student and date" });
            next(error);
        }
    });

    router.delete("/attendance/:id", authenticate, requireAdmin, async (req, res, next) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ message: "Invalid attendance ID" });
        try {
            const [result] = await pool.execute("DELETE FROM attendance_records WHERE id = ?", [id]);
            if (!result.affectedRows) return res.status(404).json({ message: "Attendance record not found" });
            res.status(200).json({ message: "Attendance record deleted" });
        } catch (error) { next(error); }
    });

    return router;
}

module.exports = { ensureCollegeDatabase, createCollegeRouter, validateStudent, positiveId, validDate, ageFromDate };
