const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { rateLimit } = require("express-rate-limit");

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const passwordBytes = value => Buffer.byteLength(value, "utf8");

function validateEmail(email) {
    return typeof email === "string" && email.length <= 254 && emailPattern.test(email.trim());
}

function validatePassword(password) {
    return typeof password === "string" && password.length >= 12 && passwordBytes(password) <= 72;
}

function publicUser(row) {
    return {
        id: row.id,
        name: row.name,
        email: row.email,
        role: row.role,
        isActive: Boolean(row.is_active)
    };
}

async function ensureBootstrapAdmin(pool) {
    const email = process.env.BOOTSTRAP_ADMIN_EMAIL;
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
    const name = process.env.BOOTSTRAP_ADMIN_NAME || "Project Admin";
    if (!email && !password) {
        const [admins] = await pool.execute("SELECT id FROM users WHERE role = 'admin' AND is_active = 1 LIMIT 1");
        if (!admins.length) throw new Error("No active admin exists. Set BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD in .env for first setup.");
        return;
    }
    if (!validateEmail(email) || !validatePassword(password) || typeof name !== "string" || !name.trim() || name.trim().length > 120) {
        throw new Error("Set a valid BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_NAME, and a BOOTSTRAP_ADMIN_PASSWORD of 12–72 bytes in .env");
    }
    const normalizedEmail = email.trim().toLowerCase();
    const [existing] = await pool.execute("SELECT id, role, is_active FROM users WHERE email = ? LIMIT 1", [normalizedEmail]);
    if (!existing.length) {
        const passwordHash = await bcrypt.hash(password, 12);
        await pool.execute(
            "INSERT INTO users (name, email, password_hash, role, is_active) VALUES (?, ?, ?, 'admin', 1)",
            [name.trim(), normalizedEmail, passwordHash]
        );
    } else if (existing[0].role !== "admin" || !existing[0].is_active) {
        await pool.execute("UPDATE users SET role = 'admin', is_active = 1 WHERE id = ?", [existing[0].id]);
    }
}

function signToken(user, secret) {
    return jwt.sign({ ver: Number(user.token_version ?? user.tokenVersion ?? 0) }, secret, {
        subject: String(user.id),
        issuer: "student-management-api",
        expiresIn: "1h",
        algorithm: "HS256"
    });
}

function createAuthMiddleware(pool, secret) {
    return async (req, res, next) => {
        const authorization = req.get("authorization") || "";
        const match = authorization.match(/^Bearer\s+(.+)$/i);
        if (!match) return res.status(401).json({ message: "Bearer token required" });
        try {
            const payload = jwt.verify(match[1], secret, {
                algorithms: ["HS256"],
                issuer: "student-management-api"
            });
            const userId = Number(payload.sub);
            if (!Number.isSafeInteger(userId) || userId < 1) {
                return res.status(401).json({ message: "Invalid or expired token" });
            }
            const [rows] = await pool.execute(
                "SELECT id, name, email, role, is_active, token_version FROM users WHERE id = ? LIMIT 1",
                [userId]
            );
            if (!rows.length || !rows[0].is_active) {
                return res.status(401).json({ message: "Account is inactive or unavailable" });
            }
            if (Number(payload.ver || 0) !== Number(rows[0].token_version || 0)) {
                return res.status(401).json({ message: "Session expired; please log in again" });
            }
            req.user = publicUser(rows[0]);
            next();
        } catch (error) {
            if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError" || error.name === "NotBeforeError") {
                return res.status(401).json({ message: "Invalid or expired token" });
            }
            next(error);
        }
    };
}

function requireRole(role) {
    return (req, res, next) => {
        if (!req.user) return res.status(401).json({ message: "Authentication required" });
        if (req.user.role !== role) return res.status(403).json({ message: "Insufficient permissions" });
        next();
    };
}

function createAuthRouter(pool, secret) {
    const router = express.Router();
    const authenticate = createAuthMiddleware(pool, secret);
    const requireAdmin = requireRole("admin");
    const authLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 10,
        standardHeaders: true,
        legacyHeaders: false,
        message: { message: "Too many authentication attempts; try again later" }
    });

    router.post("/auth/register", authLimiter, async (req, res, next) => {
        const body = req.body;
        if (!body || typeof body !== "object" || Array.isArray(body)) {
            return res.status(400).json({ message: "Request body must be a JSON object" });
        }
        const unknown = Object.keys(body).filter(key => !["name", "email", "password"].includes(key));
        if (unknown.length) return res.status(400).json({ message: `Unexpected field(s): ${unknown.join(", ")}` });
        const { name, email, password } = body;
        if (typeof name !== "string" || !name.trim() || name.trim().length > 120) {
            return res.status(400).json({ message: "name must be a non-empty string of at most 120 characters" });
        }
        if (!validateEmail(email)) return res.status(400).json({ message: "A valid email address is required" });
        if (!validatePassword(password)) return res.status(400).json({ message: "password must be at least 12 characters and no more than 72 UTF-8 bytes" });
        try {
            const passwordHash = await bcrypt.hash(password, 12);
            const [result] = await pool.execute(
                "INSERT INTO users (name, email, password_hash, role, is_active) VALUES (?, ?, ?, 'user', 1)",
                [name.trim(), email.trim().toLowerCase(), passwordHash]
            );
            const user = { id: result.insertId, name: name.trim(), email: email.trim().toLowerCase(), role: "user", isActive: true };
            res.status(201).json({ message: "Account created successfully", data: user, token: signToken(user, secret) });
        } catch (error) {
            if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "An account with this email already exists" });
            next(error);
        }
    });

    router.post("/auth/login", authLimiter, async (req, res, next) => {
        const { email, password } = req.body || {};
        if (!validateEmail(email) || typeof password !== "string" || !password.length || passwordBytes(password) > 72) {
            return res.status(400).json({ message: "A valid email and password are required" });
        }
        try {
            const [rows] = await pool.execute(
                "SELECT id, name, email, password_hash, role, is_active FROM users WHERE email = ? LIMIT 1",
                [email.trim().toLowerCase()]
            );
            const row = rows[0];
            const passwordMatches = row ? await bcrypt.compare(password, row.password_hash) : false;
            if (!row || !row.is_active || !passwordMatches) {
                return res.status(401).json({ message: "Invalid email or password" });
            }
            const user = publicUser(row);
            res.status(200).json({ message: "Login successful", data: user, token: signToken(row, secret) });
        } catch (error) { next(error); }
    });

    router.get("/auth/me", authenticate, (req, res) => {
        res.status(200).json({ data: req.user });
    });

    router.post("/auth/change-password", authenticate, async (req, res, next) => {
        const { currentPassword, newPassword } = req.body || {};
        if (typeof currentPassword !== "string" || !currentPassword.length || !validatePassword(newPassword)) {
            return res.status(400).json({ message: "Current password and a new password of at least 12 characters are required" });
        }
        try {
            const [rows] = await pool.execute("SELECT password_hash FROM users WHERE id = ?", [req.user.id]);
            if (!rows.length || !await bcrypt.compare(currentPassword, rows[0].password_hash)) {
                return res.status(401).json({ message: "Current password is incorrect" });
            }
            const passwordHash = await bcrypt.hash(newPassword, 12);
            await pool.execute("UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?", [passwordHash, req.user.id]);
            res.status(200).json({ message: "Password changed successfully. Please log in again." });
        } catch (error) { next(error); }
    });

    router.get("/users", authenticate, requireAdmin, async (req, res, next) => {
        try {
            const [rows] = await pool.execute("SELECT id, name, email, role, is_active FROM users ORDER BY id");
            res.status(200).json({ data: rows.map(publicUser) });
        } catch (error) { next(error); }
    });

    router.patch("/users/:id", authenticate, requireAdmin, async (req, res, next) => {
        const userId = Number(req.params.id);
        const body = req.body;
        if (!Number.isSafeInteger(userId) || userId < 1) return res.status(400).json({ message: "Invalid user ID" });
        if (!body || typeof body !== "object" || Array.isArray(body)) return res.status(400).json({ message: "Request body must be a JSON object" });
        const unknown = Object.keys(body).filter(key => !["name", "email", "role", "isActive"].includes(key));
        if (unknown.length) return res.status(400).json({ message: `Unexpected field(s): ${unknown.join(", ")}` });
        if (!Object.keys(body).length) return res.status(400).json({ message: "At least one user field must be supplied" });
        if (body.name !== undefined && (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 120)) {
            return res.status(400).json({ message: "name must be a non-empty string of at most 120 characters" });
        }
        if (body.email !== undefined && !validateEmail(body.email)) return res.status(400).json({ message: "A valid email address is required" });
        if (body.role !== undefined && !["admin", "user"].includes(body.role)) return res.status(400).json({ message: "role must be admin or user" });
        if (body.isActive !== undefined && typeof body.isActive !== "boolean") return res.status(400).json({ message: "isActive must be a boolean" });
        if (userId === req.user.id && (body.role === "user" || body.isActive === false)) {
            return res.status(409).json({ message: "You cannot remove your own admin access or deactivate your account" });
        }
        const fields = [];
        const values = [];
        if (body.name !== undefined) { fields.push("name = ?"); values.push(body.name.trim()); }
        if (body.email !== undefined) { fields.push("email = ?"); values.push(body.email.trim().toLowerCase()); }
        if (body.role !== undefined) { fields.push("role = ?"); values.push(body.role); }
        if (body.isActive !== undefined) { fields.push("is_active = ?"); values.push(body.isActive ? 1 : 0); }
        try {
            const connection = await pool.getConnection();
            try {
                await connection.beginTransaction();
                const [targets] = await connection.execute("SELECT id, role, is_active FROM users WHERE id = ? FOR UPDATE", [userId]);
                if (!targets.length) {
                    await connection.rollback();
                    return res.status(404).json({ message: "User not found" });
                }
                const target = targets[0];
                const removesActiveAdmin = target.role === "admin" && target.is_active && (body.role === "user" || body.isActive === false);
                if (removesActiveAdmin) {
                    const [counts] = await connection.execute("SELECT COUNT(*) AS total FROM users WHERE role = 'admin' AND is_active = 1");
                    if (Number(counts[0].total) <= 1) {
                        await connection.rollback();
                        return res.status(409).json({ message: "At least one active admin account must remain" });
                    }
                }
                await connection.execute(`UPDATE users SET ${fields.join(", ")} WHERE id = ?`, [...values, userId]);
                const [updated] = await connection.execute("SELECT id, name, email, role, is_active FROM users WHERE id = ?", [userId]);
                await connection.commit();
                res.status(200).json({ message: "User updated successfully", data: publicUser(updated[0]) });
            } catch (error) {
                await connection.rollback();
                throw error;
            } finally { connection.release(); }
        } catch (error) {
            if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "An account with this email already exists" });
            next(error);
        }
    });

    router.delete("/users/:id", authenticate, requireAdmin, async (req, res, next) => {
        const userId = Number(req.params.id);
        if (!Number.isSafeInteger(userId) || userId < 1) return res.status(400).json({ message: "Invalid user ID" });
        if (userId === req.user.id) return res.status(409).json({ message: "You cannot deactivate your own account" });
        try {
            const connection = await pool.getConnection();
            try {
                await connection.beginTransaction();
                const [targets] = await connection.execute("SELECT id, role, is_active FROM users WHERE id = ? FOR UPDATE", [userId]);
                if (!targets.length) {
                    await connection.rollback();
                    return res.status(404).json({ message: "User not found" });
                }
                if (targets[0].role === "admin" && targets[0].is_active) {
                    const [counts] = await connection.execute("SELECT COUNT(*) AS total FROM users WHERE role = 'admin' AND is_active = 1");
                    if (Number(counts[0].total) <= 1) {
                        await connection.rollback();
                        return res.status(409).json({ message: "At least one active admin account must remain" });
                    }
                }
                await connection.execute("UPDATE users SET is_active = 0 WHERE id = ?", [userId]);
                await connection.commit();
                res.status(200).json({ message: "User deactivated successfully" });
            } catch (error) {
                await connection.rollback();
                throw error;
            } finally { connection.release(); }
        } catch (error) { next(error); }
    });

    return router;
}

module.exports = { createAuthRouter, createAuthMiddleware, requireRole, validateEmail, validatePassword, ensureBootstrapAdmin };
