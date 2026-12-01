require("dotenv").config();

const path = require("node:path");
const express = require("express");
const swaggerUi = require("swagger-ui-express");
const helmet = require("helmet");
const mysql = require("mysql2/promise");
const { createAuthRouter, createAuthMiddleware, requireRole, ensureBootstrapAdmin } = require("./auth");
const { ensureCollegeDatabase, createCollegeRouter, validateStudent, positiveId } = require("./college");
const { ensureStaffDatabase, createStaffRouter } = require("./staff");
const { ensureCampusDatabase, syncLegacyTeachers, createCampusRouter } = require("./campus");
const { ensureRecordsDatabase, createRecordsRouter } = require("./records");

const app = express();
const port = Number(process.env.PORT || 3001);
const jwtSecret = process.env.JWT_SECRET;

const pool = mysql.createPool({
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "student_management",
    dateStrings: true,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

async function ensureDatabase() {
    const databaseName = process.env.DB_NAME || "student_management";
    if (!/^[A-Za-z0-9_$]+$/.test(databaseName)) {
        throw new Error("DB_NAME may contain only letters, numbers, underscores, and dollar signs");
    }
    const connection = await mysql.createConnection({
        host: process.env.DB_HOST || "localhost",
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || "root",
        password: process.env.DB_PASSWORD || ""
    });
    try {
        await connection.query(`CREATE DATABASE IF NOT EXISTS \`${databaseName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    } finally {
        await connection.end();
    }
}

const securityHeaders = helmet();
app.use((req, res, next) => req.path.startsWith("/api-docs") ? next() : securityHeaders(req, res, next));
app.use(express.json({ limit: "5mb" }));
app.use("/openapi.yaml", express.static(path.join(__dirname, "openapi.yaml")));
app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(null, {
    swaggerOptions: { url: "/openapi.yaml" },
    customSiteTitle: "Student Management API"
}));
app.use(express.static(path.join(__dirname, "public")));

if (jwtSecret) {
    const authRouter = createAuthRouter(pool, jwtSecret);
    app.use(authRouter);
    app.use("/api", authRouter);
}

const authenticate = createAuthMiddleware(pool, jwtSecret || "missing-jwt-secret");
const requireAdmin = requireRole("admin");
const collegeRouter = createCollegeRouter(pool, authenticate, requireAdmin);
const staffRouter = createStaffRouter(pool, authenticate, requireAdmin);
const campusRouter = createCampusRouter(pool, authenticate, requireAdmin);
const recordsRouter = createRecordsRouter(pool, authenticate, requireAdmin);
for (const router of [collegeRouter, staffRouter, campusRouter, recordsRouter]) {
    app.use(router);
    app.use("/api", router);
}

async function initializeDatabase() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(120) NOT NULL,
            email VARCHAR(254) NOT NULL UNIQUE,
            password_hash VARCHAR(255) NOT NULL,
            role ENUM('admin', 'user') NOT NULL DEFAULT 'user',
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            token_version INT UNSIGNED NOT NULL DEFAULT 0,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB
    `);
    const [tokenVersionColumn] = await pool.execute("SHOW COLUMNS FROM users LIKE 'token_version'");
    if (!tokenVersionColumn.length) {
        await pool.query("ALTER TABLE users ADD COLUMN token_version INT UNSIGNED NOT NULL DEFAULT 0");
    }
    await ensureCollegeDatabase(pool);
    await ensureStaffDatabase(pool);
    await ensureCampusDatabase(pool);
    await ensureRecordsDatabase(pool);
}

app.use((req, res) => res.status(404).json({ message: "Route not found" }));
app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
        return res.status(400).json({ message: "Invalid JSON in request body" });
    }
    if (error.type === "entity.too.large") {
        return res.status(413).json({ message: "Request body is too large" });
    }
    if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({ message: "Student ID already exists" });
    }
    console.error("Request failed:", error.message);
    res.status(500).json({ message: "Internal server error" });
});

async function start() {
    try {
        if (typeof jwtSecret !== "string" || Buffer.byteLength(jwtSecret) < 32) {
            throw new Error("JWT_SECRET must be set in .env and contain at least 32 bytes");
        }
        await ensureDatabase();
        await initializeDatabase();
        await ensureBootstrapAdmin(pool);
        await syncLegacyTeachers(pool);
        await pool.query("SELECT 1");
        app.listen(port, () => {
            console.log(`MySQL connected. Server running at http://localhost:${port}`);
            console.log(`Swagger UI: http://localhost:${port}/api-docs`);
        });
    } catch (error) {
        console.error("Could not connect to MySQL or initialize the database.");
        if (error.code === "ER_ACCESS_DENIED_ERROR") {
            console.error(`MySQL rejected the credentials for ${process.env.DB_USER || "root"}@${process.env.DB_HOST || "localhost"}. Set DB_USER and DB_PASSWORD in your local .env file, then restart the server.`);
        } else if (error.code === "ECONNREFUSED") {
            console.error("MySQL is not running or DB_HOST/DB_PORT is incorrect. Start MySQL and check your .env settings.");
        } else {
            console.error(error.message);
        }
        process.exitCode = 1;
        await pool.end();
    }
}

if (require.main === module) start();

module.exports = { app, pool, ensureDatabase, initializeDatabase, validateStudent, parseId: positiveId, start };
