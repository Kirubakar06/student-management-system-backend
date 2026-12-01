const express = require("express");

async function ensureCampusDatabase(pool) {
    await pool.query(`CREATE TABLE IF NOT EXISTS teachers (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        email VARCHAR(254) NULL,
        phone VARCHAR(30) NULL,
        designation VARCHAR(80) NULL,
        department_id INT UNSIGNED NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_teachers_department FOREIGN KEY (department_id) REFERENCES departments(id) ON UPDATE CASCADE ON DELETE SET NULL
    ) ENGINE=InnoDB`);
    await pool.query(`CREATE TABLE IF NOT EXISTS courses (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        code VARCHAR(30) NOT NULL UNIQUE,
        name VARCHAR(120) NOT NULL,
        department_id INT UNSIGNED NOT NULL,
        credits TINYINT UNSIGNED NOT NULL DEFAULT 3,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_courses_department FOREIGN KEY (department_id) REFERENCES departments(id) ON UPDATE CASCADE ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await pool.query(`CREATE TABLE IF NOT EXISTS student_fees (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        student_id INT UNSIGNED NOT NULL,
        title VARCHAR(120) NOT NULL,
        amount DECIMAL(10,2) NOT NULL,
        amount_paid DECIMAL(10,2) NOT NULL DEFAULT 0,
        due_date DATE NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_fees_student FOREIGN KEY (student_id) REFERENCES students(id) ON UPDATE CASCADE ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await pool.query(`CREATE TABLE IF NOT EXISTS exams (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        course_id INT UNSIGNED NOT NULL,
        exam_date DATE NULL,
        max_marks DECIMAL(7,2) NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_exams_course FOREIGN KEY (course_id) REFERENCES courses(id) ON UPDATE CASCADE ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await pool.query(`CREATE TABLE IF NOT EXISTS exam_results (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        exam_id INT UNSIGNED NOT NULL,
        student_id INT UNSIGNED NOT NULL,
        marks DECIMAL(7,2) NOT NULL,
        grade VARCHAR(10) NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_result_exam_student (exam_id, student_id),
        CONSTRAINT fk_results_exam FOREIGN KEY (exam_id) REFERENCES exams(id) ON UPDATE CASCADE ON DELETE CASCADE,
        CONSTRAINT fk_results_student FOREIGN KEY (student_id) REFERENCES students(id) ON UPDATE CASCADE ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await pool.query(`CREATE TABLE IF NOT EXISTS notifications (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        title VARCHAR(160) NOT NULL,
        message VARCHAR(1000) NOT NULL,
        created_by INT UNSIGNED NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_notifications_creator FOREIGN KEY (created_by) REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await pool.query(`CREATE TABLE IF NOT EXISTS notification_reads (
        notification_id INT UNSIGNED NOT NULL,
        user_id INT UNSIGNED NOT NULL,
        read_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (notification_id, user_id),
        CONSTRAINT fk_notification_reads_notice FOREIGN KEY (notification_id) REFERENCES notifications(id) ON UPDATE CASCADE ON DELETE CASCADE,
        CONSTRAINT fk_notification_reads_user FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB`);
    await pool.query(`CREATE TABLE IF NOT EXISTS user_settings (
        user_id INT UNSIGNED NOT NULL PRIMARY KEY,
        notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        theme ENUM('light', 'dark', 'system') NOT NULL DEFAULT 'light',
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        CONSTRAINT fk_user_settings_user FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE
    ) ENGINE=InnoDB`);
}

async function syncLegacyTeachers(pool) {
    const [admins] = await pool.query("SELECT id FROM users WHERE role = 'admin' AND is_active = 1 ORDER BY id LIMIT 1");
    if (!admins.length) return;
    const [teachers] = await pool.query("SELECT t.id,t.name,t.email,t.phone,t.designation,d.name AS departmentName FROM teachers t LEFT JOIN departments d ON d.id=t.department_id ORDER BY t.id");
    for (const teacher of teachers) {
        const [existing] = await pool.execute(`
            SELECT id FROM module_records
            WHERE module_key='teachers' AND archived_at IS NULL
              AND JSON_UNQUOTE(JSON_EXTRACT(record_data,'$.name')) = ?
              AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(record_data,'$.email')),'') = COALESCE(?,'')
            LIMIT 1
        `, [teacher.name, teacher.email]);
        if (existing.length) continue;
        const values = {
            name: teacher.name,
            email: teacher.email,
            phone: teacher.phone,
            department: teacher.departmentName || "Unassigned",
            designation: teacher.designation,
        };
        await pool.execute("INSERT INTO module_records (module_key,record_data,created_by) VALUES ('teachers',?,?)", [JSON.stringify(values), admins[0].id]);
    }
}

function createCampusRouter(pool, authenticate, requireAdmin) {
    const router = express.Router();
    const idOk = value => /^\d+$/.test(String(value)) && Number(value) > 0;
    const text = (value, max) => typeof value === "string" && value.trim().length > 0 && value.trim().length <= max;
    const fail = (res, message) => res.status(400).json({ message });
    router.use(authenticate);

    router.get("/teachers", async (_req, res, next) => {
        try {
            const [rows] = await pool.query("SELECT id,record_data AS recordData FROM module_records WHERE module_key='teachers' AND archived_at IS NULL ORDER BY created_at DESC,id DESC");
            const data = rows.map(row => {
                const values = typeof row.recordData === "string" ? JSON.parse(row.recordData) : row.recordData;
                return { id: row.id, name: values.name, email: values.email || null, phone: values.phone || null, designation: values.designation || null, departmentName: values.department || "Unassigned" };
            });
            res.json({ data });
        } catch (e) { next(e); }
    });
    router.post("/teachers", requireAdmin, async (req, res, next) => {
        const b = req.body || {}; if (!text(b.name, 120) || (b.email && !text(b.email, 254)) || (b.departmentId && !idOk(b.departmentId))) return fail(res, "Provide a teacher name and valid optional details");
        try {
            let department = "Unassigned";
            if (b.departmentId) { const [rows] = await pool.execute("SELECT name FROM departments WHERE id=?", [b.departmentId]); if (!rows.length) return fail(res, "Choose a valid department"); department = rows[0].name; }
            const values = { name: b.name.trim(), email: b.email?.trim() || null, phone: b.phone?.trim() || null, designation: b.designation?.trim() || null, joiningDate: null, department };
            const [r] = await pool.execute("INSERT INTO module_records(module_key,record_data,created_by) VALUES('teachers',?,?)", [JSON.stringify(values), req.user.id]);
            res.status(201).json({ message: "Teacher added", id: r.insertId });
        } catch (e) { next(e); }
    });
    router.delete("/teachers/:id", requireAdmin, async (req, res, next) => { if (!idOk(req.params.id)) return fail(res, "Invalid teacher ID"); try { const [r] = await pool.execute("UPDATE module_records SET archived_at=CURRENT_TIMESTAMP WHERE module_key='teachers' AND id=? AND archived_at IS NULL", [req.params.id]); if (!r.affectedRows) return res.status(404).json({ message: "Teacher not found" }); res.json({ message: "Teacher deleted" }); } catch (e) { next(e); } });

    router.get("/courses", async (_req, res, next) => { try { const [data] = await pool.query("SELECT c.id,c.code,c.name,c.department_id AS departmentId,d.name AS departmentName,c.credits FROM courses c JOIN departments d ON d.id=c.department_id ORDER BY c.name"); res.json({ data }); } catch (e) { next(e); } });
    router.post("/courses", requireAdmin, async (req, res, next) => { const b=req.body||{}; if(!text(b.code,30)||!text(b.name,120)||!idOk(b.departmentId)||!Number.isInteger(b.credits)||b.credits<1||b.credits>30)return fail(res,"Provide course code, name, department, and credits (1-30)"); try{const [r]=await pool.execute("INSERT INTO courses(code,name,department_id,credits) VALUES(?,?,?,?)",[b.code.trim().toUpperCase(),b.name.trim(),b.departmentId,b.credits]);res.status(201).json({message:"Course added",id:r.insertId});}catch(e){if(e.code==="ER_DUP_ENTRY")return res.status(409).json({message:"Course code already exists"});next(e);} });
    router.delete("/courses/:id", requireAdmin, async (req,res,next)=>{if(!idOk(req.params.id))return fail(res,"Invalid course ID");try{const[r]=await pool.execute("DELETE FROM courses WHERE id=?",[req.params.id]);if(!r.affectedRows)return res.status(404).json({message:"Course not found"});res.json({message:"Course deleted"});}catch(e){if(e.code==="ER_ROW_IS_REFERENCED_2")return res.status(409).json({message:"Course has exams and cannot be deleted"});next(e);}});

    router.get("/fees", async (_req,res,next)=>{try{const[data]=await pool.query("SELECT f.id,f.student_id AS studentId,s.name AS studentName,s.admission_no AS admissionNo,f.title,f.amount,f.amount_paid AS amountPaid,f.due_date AS dueDate,CASE WHEN f.amount_paid>=f.amount THEN 'paid' WHEN f.amount_paid>0 THEN 'partial' ELSE 'pending' END AS status FROM student_fees f JOIN students s ON s.id=f.student_id ORDER BY f.due_date IS NULL,f.due_date,s.name");res.json({data});}catch(e){next(e);}});
    router.post("/fees", requireAdmin, async(req,res,next)=>{const b=req.body||{};if(!idOk(b.studentId)||!text(b.title,120)||!Number.isFinite(b.amount)||b.amount<=0||b.amount>10000000||!(b.dueDate===null||b.dueDate===undefined||/^\d{4}-\d\d-\d\d$/.test(b.dueDate)))return fail(res,"Provide a student, fee title, positive amount, and optional due date");try{const[r]=await pool.execute("INSERT INTO student_fees(student_id,title,amount,due_date) VALUES(?,?,?,?)",[b.studentId,b.title.trim(),b.amount,b.dueDate||null]);res.status(201).json({message:"Fee added",id:r.insertId});}catch(e){next(e);}});
    router.patch("/fees/:id", requireAdmin, async(req,res,next)=>{const paid=req.body?.amountPaid;if(!idOk(req.params.id)||!Number.isFinite(paid)||paid<0)return fail(res,"Provide a valid amountPaid");try{const[fee]=await pool.execute("SELECT amount FROM student_fees WHERE id=?",[req.params.id]);if(!fee.length)return res.status(404).json({message:"Fee not found"});if(paid>Number(fee[0].amount))return fail(res,"Amount paid cannot exceed total fee");await pool.execute("UPDATE student_fees SET amount_paid=? WHERE id=?",[paid,req.params.id]);res.json({message:"Fee payment updated"});}catch(e){next(e);}});

    router.get("/exams", async(_req,res,next)=>{try{const[data]=await pool.query("SELECT e.id,e.name,e.course_id AS courseId,c.code AS courseCode,c.name AS courseName,e.exam_date AS examDate,e.max_marks AS maxMarks FROM exams e JOIN courses c ON c.id=e.course_id ORDER BY e.exam_date DESC,e.name");res.json({data});}catch(e){next(e);}});
    router.post("/exams",requireAdmin,async(req,res,next)=>{const b=req.body||{};if(!text(b.name,120)||!idOk(b.courseId)||!Number.isFinite(b.maxMarks)||b.maxMarks<=0||!(b.examDate===null||b.examDate===undefined||/^\d{4}-\d\d-\d\d$/.test(b.examDate)))return fail(res,"Provide exam name, course, max marks, and optional date");try{const[r]=await pool.execute("INSERT INTO exams(name,course_id,exam_date,max_marks) VALUES(?,?,?,?)",[b.name.trim(),b.courseId,b.examDate||null,b.maxMarks]);res.status(201).json({message:"Exam added",id:r.insertId});}catch(e){next(e);}});
    router.get("/results",async(_req,res,next)=>{try{const[data]=await pool.query("SELECT r.id,r.student_id AS studentId,s.name AS studentName,s.admission_no AS admissionNo,r.exam_id AS examId,e.name AS examName,c.code AS courseCode,r.marks,e.max_marks AS maxMarks,r.grade FROM exam_results r JOIN students s ON s.id=r.student_id JOIN exams e ON e.id=r.exam_id JOIN courses c ON c.id=e.course_id ORDER BY e.exam_date DESC,s.name");res.json({data});}catch(e){next(e);}});
    router.put("/results/:examId/:studentId",requireAdmin,async(req,res,next)=>{const marks=req.body?.marks;if(!idOk(req.params.examId)||!idOk(req.params.studentId)||!Number.isFinite(marks)||marks<0)return fail(res,"Provide valid exam/student IDs and marks");try{const[exam]=await pool.execute("SELECT max_marks AS maxMarks FROM exams WHERE id=?",[req.params.examId]);if(!exam.length)return res.status(404).json({message:"Exam not found"});if(marks>Number(exam[0].maxMarks))return fail(res,"Marks cannot exceed the exam maximum");await pool.execute("INSERT INTO exam_results(exam_id,student_id,marks,grade) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE marks=VALUES(marks),grade=VALUES(grade)",[req.params.examId,req.params.studentId,marks,req.body.grade||null]);res.json({message:"Result saved"});}catch(e){next(e);}});

    router.get("/notifications",async(req,res,next)=>{try{const[data]=await pool.execute("SELECT n.id,n.title,n.message,n.created_at AS createdAt,(nr.user_id IS NOT NULL) AS isRead FROM notifications n LEFT JOIN notification_reads nr ON nr.notification_id=n.id AND nr.user_id=? ORDER BY n.created_at DESC LIMIT 100",[req.user.id]);res.json({data});}catch(e){next(e);}});
    router.post("/notifications",requireAdmin,async(req,res,next)=>{const b=req.body||{};if(!text(b.title,160)||!text(b.message,1000))return fail(res,"Provide a title and message");try{const[r]=await pool.execute("INSERT INTO notifications(title,message,created_by) VALUES(?,?,?)",[b.title.trim(),b.message.trim(),req.user.id]);res.status(201).json({message:"Notification published",id:r.insertId});}catch(e){next(e);}});
    router.patch("/notifications/:id/read",async(req,res,next)=>{if(!idOk(req.params.id))return fail(res,"Invalid notification ID");try{const[notice]=await pool.execute("SELECT id FROM notifications WHERE id=?",[req.params.id]);if(!notice.length)return res.status(404).json({message:"Notification not found"});await pool.execute("INSERT IGNORE INTO notification_reads(notification_id,user_id) VALUES(?,?)",[req.params.id,req.user.id]);res.json({message:"Notification marked read"});}catch(e){next(e);}});

    router.get("/settings",async(req,res,next)=>{try{await pool.execute("INSERT IGNORE INTO user_settings(user_id) VALUES(?)",[req.user.id]);const[data]=await pool.execute("SELECT notifications_enabled AS notificationsEnabled,theme FROM user_settings WHERE user_id=?",[req.user.id]);res.json({data:data[0]});}catch(e){next(e);}});
    router.put("/settings",async(req,res,next)=>{const b=req.body||{};if(typeof b.notificationsEnabled!=="boolean"||!["light","dark","system"].includes(b.theme))return fail(res,"Choose a theme and notification preference");try{await pool.execute("INSERT INTO user_settings(user_id,notifications_enabled,theme) VALUES(?,?,?) ON DUPLICATE KEY UPDATE notifications_enabled=VALUES(notifications_enabled),theme=VALUES(theme)",[req.user.id,b.notificationsEnabled,b.theme]);res.json({message:"Settings saved",data:b});}catch(e){next(e);}});

    return router;
}

module.exports = { ensureCampusDatabase, syncLegacyTeachers, createCampusRouter };
