const express = require("express");

function positiveId(value) {
    if (!/^\d+$/.test(String(value))) return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 4294967295 ? parsed : null;
}

function validDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

async function ensureStaffDatabase(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS timetable_entries (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            section_id INT UNSIGNED NOT NULL,
            subject VARCHAR(120) NOT NULL,
            day_of_week TINYINT UNSIGNED NOT NULL,
            start_time TIME NOT NULL,
            end_time TIME NOT NULL,
            room VARCHAR(80) NULL,
            instructor_id INT UNSIGNED NULL,
            instructor_name VARCHAR(120) NULL,
            created_by_user_id INT UNSIGNED NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            CONSTRAINT chk_timetable_day CHECK (day_of_week BETWEEN 1 AND 6),
            CONSTRAINT fk_timetable_section FOREIGN KEY (section_id) REFERENCES sections(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            CONSTRAINT fk_timetable_instructor FOREIGN KEY (instructor_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
            CONSTRAINT fk_timetable_creator FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            KEY idx_timetable_section_day (section_id, day_of_week, start_time)
        ) ENGINE=InnoDB
    `);
    const [instructorNameColumn] = await pool.query("SHOW COLUMNS FROM timetable_entries LIKE 'instructor_name'");
    if (!instructorNameColumn.length) {
        await pool.query("ALTER TABLE timetable_entries ADD COLUMN instructor_name VARCHAR(120) NULL AFTER instructor_id");
    }
    await pool.query(`
        CREATE TABLE IF NOT EXISTS staff_leaves (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            leave_type VARCHAR(40) NOT NULL,
            start_date DATE NOT NULL,
            end_date DATE NOT NULL,
            reason VARCHAR(500) NULL,
            status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
            reviewed_by_user_id INT UNSIGNED NULL,
            reviewed_at TIMESTAMP NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            CONSTRAINT chk_staff_leave_dates CHECK (end_date >= start_date),
            CONSTRAINT fk_staff_leave_user FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
            CONSTRAINT fk_staff_leave_reviewer FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
            KEY idx_staff_leave_dates (start_date, end_date, status)
        ) ENGINE=InnoDB
    `);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS audit_logs (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            actor_user_id INT UNSIGNED NULL,
            action VARCHAR(12) NOT NULL,
            resource VARCHAR(80) NOT NULL,
            resource_id VARCHAR(80) NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            CONSTRAINT fk_audit_actor FOREIGN KEY (actor_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
            KEY idx_audit_created (created_at),
            KEY idx_audit_resource (resource, resource_id)
        ) ENGINE=InnoDB
    `);
}

function createStaffRouter(pool, authenticate, requireAdmin) {
    const router = express.Router();
    router.use((req, res, next) => {
        if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
            let responseResourceId = null;
            const originalJson = res.json.bind(res);
            res.json = body => {
                if (body?.data?.id !== undefined) responseResourceId = String(body.data.id);
                return originalJson(body);
            };
            res.once("finish", () => {
                if (!req.user || res.statusCode >= 400) return;
                const resource = (req.route?.path || req.path).split("/").filter(Boolean)[0] || "staff";
                const resourceId = req.params?.id || responseResourceId || null;
                pool.execute("INSERT INTO audit_logs (actor_user_id, action, resource, resource_id) VALUES (?, ?, ?, ?)", [req.user.id, req.method, resource, resourceId === null ? null : String(resourceId)]).catch(error => console.error("Could not record audit event:", error.message));
            });
        }
        next();
    });
    const dayNames = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const timetableSelect = `SELECT t.id, t.section_id AS sectionId, sec.name AS sectionName, d.id AS departmentId, d.code AS departmentCode, d.name AS departmentName,
        t.subject, t.day_of_week AS dayOfWeek, t.start_time AS startTime, t.end_time AS endTime, t.room,
        t.instructor_id AS instructorId, COALESCE(t.instructor_name, u.name) AS instructorName
        FROM timetable_entries t JOIN sections sec ON sec.id = t.section_id JOIN departments d ON d.id = sec.department_id
        LEFT JOIN users u ON u.id = t.instructor_id`;

    router.get("/timetable", authenticate, async (req, res, next) => {
        try {
            const values = [];
            const conditions = [];
            if (req.query.sectionId !== undefined) {
                const sectionId = positiveId(req.query.sectionId);
                if (!sectionId) return res.status(400).json({ message: "Invalid sectionId" });
                conditions.push("t.section_id = ?");
                values.push(sectionId);
            }
            if (req.query.departmentId !== undefined) {
                const departmentId = positiveId(req.query.departmentId);
                if (!departmentId) return res.status(400).json({ message: "Invalid departmentId" });
                conditions.push("d.id = ?");
                values.push(departmentId);
            }
            const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
            const [rows] = await pool.execute(`${timetableSelect} ${where} ORDER BY t.day_of_week, t.start_time`, values);
            res.json({ data: rows.map(row => ({ ...row, dayName: dayNames[row.dayOfWeek] })) });
        } catch (error) { next(error); }
    });

    router.post("/timetable", authenticate, requireAdmin, async (req, res, next) => {
        const body = req.body || {};
        const sectionId = positiveId(body.sectionId);
        const instructorId = body.instructorId === undefined || body.instructorId === null || body.instructorId === "" ? null : positiveId(body.instructorId);
        const instructorName = typeof body.instructorName === "string" ? body.instructorName.trim() || null : null;
        const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
        if (!sectionId || typeof body.subject !== "string" || !body.subject.trim() || body.subject.trim().length > 120 || !Number.isInteger(body.dayOfWeek) || body.dayOfWeek < 1 || body.dayOfWeek > 6 || !timePattern.test(body.startTime) || !timePattern.test(body.endTime) || body.startTime >= body.endTime) {
            return res.status(400).json({ message: "Provide section, subject, weekday (1–6), and valid start/end times" });
        }
        if (body.instructorId !== undefined && body.instructorId !== null && body.instructorId !== "" && !instructorId) return res.status(400).json({ message: "Invalid instructorId" });
        if (body.instructorName !== undefined && body.instructorName !== null && (typeof body.instructorName !== "string" || body.instructorName.trim().length > 120)) return res.status(400).json({ message: "instructorName must be text of at most 120 characters" });
        if (body.room !== undefined && body.room !== null && (typeof body.room !== "string" || body.room.length > 80)) return res.status(400).json({ message: "room must be at most 80 characters" });
        try {
            const [sections] = await pool.execute("SELECT id FROM sections WHERE id = ?", [sectionId]);
            if (!sections.length) return res.status(400).json({ message: "Choose a valid section" });
            if (instructorId) {
                const [staff] = await pool.execute("SELECT id FROM users WHERE id = ? AND is_active = 1", [instructorId]);
                if (!staff.length) return res.status(400).json({ message: "Choose an active staff member" });
            }
            const [result] = await pool.execute("INSERT INTO timetable_entries (section_id, subject, day_of_week, start_time, end_time, room, instructor_id, instructor_name, created_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [sectionId, body.subject.trim(), body.dayOfWeek, `${body.startTime}:00`, `${body.endTime}:00`, body.room?.trim() || null, instructorId, instructorName, req.user.id]);
            const [rows] = await pool.execute(`${timetableSelect} WHERE t.id = ?`, [result.insertId]);
            res.status(201).json({ message: "Timetable entry created", data: { ...rows[0], dayName: dayNames[rows[0].dayOfWeek] } });
        } catch (error) { next(error); }
    });

    router.delete("/timetable/:id", authenticate, requireAdmin, async (req, res, next) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ message: "Invalid timetable ID" });
        try {
            const [result] = await pool.execute("DELETE FROM timetable_entries WHERE id = ?", [id]);
            if (!result.affectedRows) return res.status(404).json({ message: "Timetable entry not found" });
            res.json({ message: "Timetable entry deleted" });
        } catch (error) { next(error); }
    });

    router.get("/staff/leaves", authenticate, async (req, res, next) => {
        try {
            const admin = req.user.role === "admin";
            const [rows] = await pool.execute(`SELECT l.id, l.user_id AS userId, u.name AS staffName, l.leave_type AS leaveType, l.start_date AS startDate, l.end_date AS endDate, l.reason, l.status, l.reviewed_by_user_id AS reviewedByUserId, l.created_at AS createdAt FROM staff_leaves l JOIN users u ON u.id = l.user_id ${admin ? "" : "WHERE l.user_id = ?"} ORDER BY l.created_at DESC`, admin ? [] : [req.user.id]);
            res.json({ data: rows });
        } catch (error) { next(error); }
    });

    router.post("/staff/leaves", authenticate, async (req, res, next) => {
        const body = req.body || {};
        if (typeof body.leaveType !== "string" || !body.leaveType.trim() || body.leaveType.trim().length > 40 || !validDate(body.startDate) || !validDate(body.endDate) || body.endDate < body.startDate || (body.reason != null && (typeof body.reason !== "string" || body.reason.length > 500))) return res.status(400).json({ message: "Provide a leave type, valid dates, and an optional reason" });
        try {
            const [result] = await pool.execute("INSERT INTO staff_leaves (user_id, leave_type, start_date, end_date, reason) VALUES (?, ?, ?, ?, ?)", [req.user.id, body.leaveType.trim(), body.startDate, body.endDate, body.reason?.trim() || null]);
            res.status(201).json({ message: "Leave request submitted", data: { id: result.insertId, userId: req.user.id, leaveType: body.leaveType.trim(), startDate: body.startDate, endDate: body.endDate, reason: body.reason?.trim() || null, status: "pending" } });
        } catch (error) { next(error); }
    });

    router.patch("/staff/leaves/:id", authenticate, requireAdmin, async (req, res, next) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ message: "Invalid leave request ID" });
        if (!req.body || !["approved", "rejected"].includes(req.body.status) || Object.keys(req.body).some(key => key !== "status")) return res.status(400).json({ message: "status must be approved or rejected" });
        try {
            const [result] = await pool.execute("UPDATE staff_leaves SET status = ?, reviewed_by_user_id = ?, reviewed_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'", [req.body.status, req.user.id, id]);
            if (!result.affectedRows) {
                const [exists] = await pool.execute("SELECT id FROM staff_leaves WHERE id = ?", [id]);
                return res.status(exists.length ? 409 : 404).json({ message: exists.length ? "Leave request has already been reviewed" : "Leave request not found" });
            }
            res.json({ message: `Leave request ${req.body.status}` });
        } catch (error) { next(error); }
    });

    router.get("/reports/attendance-low", authenticate, async (req, res, next) => {
        const threshold = req.query.threshold === undefined ? 75 : Number(req.query.threshold);
        if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) return res.status(400).json({ message: "threshold must be between 0 and 100" });
        const from = req.query.from;
        const to = req.query.to;
        if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) return res.status(400).json({ message: "Provide a valid date range" });
        const departmentId = req.query.departmentId === undefined ? null : positiveId(req.query.departmentId);
        if (req.query.departmentId !== undefined && !departmentId) return res.status(400).json({ message: "Invalid departmentId" });
        try {
            const [rows] = await pool.execute(`
                SELECT s.id AS studentId, s.name, s.admission_no AS admissionNo, d.code AS departmentCode, d.name AS departmentName,
                    sec.name AS sectionName, COUNT(a.id) AS markedDays,
                    SUM(a.status IN ('present', 'late')) AS attendedDays,
                    ROUND(100 * SUM(a.status IN ('present', 'late')) / NULLIF(COUNT(a.id), 0), 1) AS attendanceRate
                FROM students s JOIN departments d ON d.id = s.department_id LEFT JOIN sections sec ON sec.id = s.section_id
                JOIN attendance_records a ON a.student_id = s.id AND a.status <> 'excused'
                    AND (? IS NULL OR a.attendance_date >= ?) AND (? IS NULL OR a.attendance_date <= ?)
                WHERE s.status = 'active' AND (? IS NULL OR s.department_id = ?)
                GROUP BY s.id, s.name, s.admission_no, d.code, d.name, sec.name
                HAVING attendanceRate < ? ORDER BY attendanceRate, s.name
            `, [from || null, from || null, to || null, to || null, departmentId, departmentId, threshold]);
            res.json({ data: rows.map(row => ({ ...row, markedDays: Number(row.markedDays), attendedDays: Number(row.attendedDays), attendanceRate: Number(row.attendanceRate), threshold })) });
        } catch (error) { next(error); }
    });

    router.get("/audit-logs", authenticate, requireAdmin, async (req, res, next) => {
        const limit = req.query.limit === undefined ? 100 : Number(req.query.limit);
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) return res.status(400).json({ message: "limit must be an integer from 1 to 500" });
        try {
            const [rows] = await pool.execute("SELECT a.id, a.actor_user_id AS actorUserId, COALESCE(u.name, 'Former staff') AS actorName, a.action, a.resource, a.resource_id AS resourceId, a.created_at AS createdAt FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id ORDER BY a.id DESC LIMIT ?", [limit]);
            res.json({ data: rows });
        } catch (error) { next(error); }
    });

    return router;
}

module.exports = { ensureStaffDatabase, createStaffRouter };
