const express = require("express");

const recordFields = {
    teachers: { required: ["name", "department"], fields: ["name", "email", "phone", "department", "designation", "joiningDate"] },
    courses: { required: ["name", "department"], fields: ["name", "code", "department", "duration", "description"] },
    attendance: { required: ["course", "date"], fields: ["course", "date", "present", "notes"] },
    fees: { required: ["student", "amount"], fields: ["student", "amount", "course", "date", "method", "dueDate", "paymentDate"] },
    exams: { required: ["name", "course", "date"], fields: ["name", "course", "date", "duration", "type", "notes"] },
    notifications: { required: ["subject", "audience"], fields: ["subject", "audience", "sendDate", "message"] },
    results: { required: ["exam", "course"], fields: ["exam", "course", "date", "grade", "notes", "remarks"] },
};

function validateRecord(moduleKey, data, { partial = false } = {}) {
    const definition = recordFields[moduleKey];
    if (!definition) return "Unsupported record module";
    if (!data || typeof data !== "object" || Array.isArray(data)) return "Request body must be a JSON object";
    const unknown = Object.keys(data).filter(key => !definition.fields.includes(key));
    if (unknown.length) return `Unexpected field(s): ${unknown.join(", ")}`;
    if (partial && !Object.keys(data).length) return "At least one record field is required";
    if (!partial) for (const field of definition.required) {
        if (data[field] === undefined || data[field] === null || String(data[field]).trim() === "") return `${field} is required`;
    }
    for (const [field, value] of Object.entries(data)) {
        if (value === undefined || value === null) continue;
        if (typeof value !== "string" && typeof value !== "number") return `${field} must be text or a number`;
        if (String(value).length > 1000) return `${field} must be no more than 1000 characters`;
        if (definition.required.includes(field) && !String(value).trim()) return `${field} cannot be empty`;
    }
    if (moduleKey === "fees" && data.amount !== undefined && (!Number.isFinite(Number(data.amount)) || Number(data.amount) <= 0)) return "amount must be a positive number";
    if (moduleKey === "attendance" && data.present !== undefined && (!Number.isInteger(Number(data.present)) || Number(data.present) < 0)) return "present must be a non-negative whole number";
    return null;
}

async function ensureRecordsDatabase(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS module_records (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            module_key VARCHAR(24) NOT NULL,
            record_data JSON NOT NULL,
            created_by INT UNSIGNED NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            archived_at TIMESTAMP NULL DEFAULT NULL,
            INDEX idx_module_records_list (module_key, archived_at, created_at),
            CONSTRAINT fk_module_records_user FOREIGN KEY (created_by) REFERENCES users(id)
                ON UPDATE CASCADE ON DELETE RESTRICT
        ) ENGINE=InnoDB
    `);
}

function recordRow(row) {
    return { id: row.id, module: row.moduleKey, values: typeof row.recordData === "string" ? JSON.parse(row.recordData) : row.recordData, createdAt: row.createdAt, updatedAt: row.updatedAt };
}

function createRecordsRouter(pool, authenticate, requireAdmin) {
    const router = express.Router();
    const selectRecord = "SELECT id, module_key AS moduleKey, record_data AS recordData, created_at AS createdAt, updated_at AS updatedAt FROM module_records";

    router.get("/records/summary", authenticate, async (_req, res, next) => {
        try {
            const [counts] = await pool.execute("SELECT module_key AS moduleKey, COUNT(*) AS total FROM module_records WHERE archived_at IS NULL GROUP BY module_key");
            const [fees] = await pool.execute("SELECT COALESCE(SUM(CAST(JSON_UNQUOTE(JSON_EXTRACT(record_data, '$.amount')) AS DECIMAL(16, 2))), 0) AS total FROM module_records WHERE module_key = 'fees' AND archived_at IS NULL");
            const data = Object.fromEntries([...Object.keys(recordFields), "students"].map(key => [key, 0]));
            for (const row of counts) data[row.moduleKey] = Number(row.total);
            const [students] = await pool.execute("SELECT COUNT(*) AS total FROM students WHERE status = 'active'");
            data.students = Number(students[0].total);
            data.feesCollected = Number(fees[0].total);
            res.status(200).json({ data });
        } catch (error) { next(error); }
    });

    router.get("/sidebar", authenticate, async (_req, res, next) => {
        try {
            const [counts] = await pool.execute("SELECT module_key AS moduleKey, COUNT(*) AS total FROM module_records WHERE archived_at IS NULL GROUP BY module_key");
            const [studentRows] = await pool.execute("SELECT COUNT(*) AS total FROM students WHERE status = 'active'");
            const countByKey = Object.fromEntries(counts.map(row => [row.moduleKey, Number(row.total)]));
            const data = [
                { key: "dashboard", label: "Dashboard", path: "/dashboard" },
                { key: "students", label: "Students", path: "/students", children: [{ label: "Student list", path: "/students" }, { label: "Add student", path: "/students/new" }] },
                { key: "teachers", label: "Teachers", path: "/teachers" },
                { key: "courses", label: "Courses", path: "/courses" },
                { key: "attendance", label: "Attendance", path: "/attendance" },
                { key: "fees", label: "Fees", path: "/fees", children: [{ label: "Fee records", path: "/fees" }, { label: "Add payment", path: "/fees/add-payment" }] },
                { key: "exams", label: "Exams & Results", path: "/exams", children: [{ label: "Exam schedules", path: "/exams" }, { label: "Results", path: "/results" }] },
                { key: "timetable", label: "Timetable", path: "/timetable" },
                { key: "notifications", label: "Notifications", path: "/notifications", children: [{ label: "All notifications", path: "/notifications" }, { label: "Send notice", path: "/notifications/new" }] },
                { key: "reports", label: "Reports", path: "/reports" },
                { key: "settings", label: "Settings", path: "/settings" },
            ].map(module => ({ ...module, count: module.key === "students" ? Number(studentRows[0].total) : (countByKey[module.key] || 0) }));
            res.status(200).json({ data });
        } catch (error) { next(error); }
    });

    router.get("/records/:module", authenticate, async (req, res, next) => {
        const moduleKey = req.params.module.toLowerCase();
        if (!recordFields[moduleKey]) return res.status(404).json({ message: "Unsupported record module" });
        try {
            const [rows] = await pool.execute(`${selectRecord} WHERE module_key = ? AND archived_at IS NULL ORDER BY created_at DESC, id DESC`, [moduleKey]);
            res.status(200).json({ data: rows.map(recordRow) });
        } catch (error) { next(error); }
    });
    router.get("/records/:module/:id", authenticate, async (req, res, next) => {
        const moduleKey = req.params.module.toLowerCase(), id = Number(req.params.id);
        if (!recordFields[moduleKey]) return res.status(404).json({ message: "Unsupported record module" });
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Invalid record ID" });
        try {
            const [rows] = await pool.execute(`${selectRecord} WHERE module_key = ? AND id = ? AND archived_at IS NULL`, [moduleKey, id]);
            if (!rows.length) return res.status(404).json({ message: "Record not found" });
            res.status(200).json({ data: recordRow(rows[0]) });
        } catch (error) { next(error); }
    });
    router.post("/records/:module", authenticate, requireAdmin, async (req, res, next) => {
        const moduleKey = req.params.module.toLowerCase(), validationError = validateRecord(moduleKey, req.body);
        if (validationError) return res.status(400).json({ message: validationError });
        try {
            const [result] = await pool.execute("INSERT INTO module_records (module_key, record_data, created_by) VALUES (?, ?, ?)", [moduleKey, JSON.stringify(req.body), req.user.id]);
            const [rows] = await pool.execute(`${selectRecord} WHERE id = ?`, [result.insertId]);
            res.status(201).json({ message: "Record saved successfully", data: recordRow(rows[0]) });
        } catch (error) { next(error); }
    });
    router.put("/records/:module/:id", authenticate, requireAdmin, async (req, res, next) => {
        const moduleKey = req.params.module.toLowerCase(), id = Number(req.params.id);
        if (!recordFields[moduleKey]) return res.status(404).json({ message: "Unsupported record module" });
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Invalid record ID" });
        const validationError = validateRecord(moduleKey, req.body, { partial: true });
        if (validationError) return res.status(400).json({ message: validationError });
        try {
            const [existing] = await pool.execute(`${selectRecord} WHERE module_key = ? AND id = ? AND archived_at IS NULL`, [moduleKey, id]);
            if (!existing.length) return res.status(404).json({ message: "Record not found" });
            const values = { ...recordRow(existing[0]).values, ...req.body };
            const completeError = validateRecord(moduleKey, values);
            if (completeError) return res.status(400).json({ message: completeError });
            await pool.execute("UPDATE module_records SET record_data = ? WHERE module_key = ? AND id = ?", [JSON.stringify(values), moduleKey, id]);
            const [rows] = await pool.execute(`${selectRecord} WHERE module_key = ? AND id = ?`, [moduleKey, id]);
            res.status(200).json({ message: "Record updated successfully", data: recordRow(rows[0]) });
        } catch (error) { next(error); }
    });
    router.delete("/records/:module/:id", authenticate, requireAdmin, async (req, res, next) => {
        const moduleKey = req.params.module.toLowerCase(), id = Number(req.params.id);
        if (!recordFields[moduleKey]) return res.status(404).json({ message: "Unsupported record module" });
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Invalid record ID" });
        try {
            const [result] = await pool.execute("UPDATE module_records SET archived_at = CURRENT_TIMESTAMP WHERE module_key = ? AND id = ? AND archived_at IS NULL", [moduleKey, id]);
            if (!result.affectedRows) return res.status(404).json({ message: "Record not found" });
            res.status(200).json({ message: "Record archived successfully" });
        } catch (error) { next(error); }
    });
    return router;
}

module.exports = { createRecordsRouter, ensureRecordsDatabase, validateRecord };
