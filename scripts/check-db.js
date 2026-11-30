const { ensureDatabase, initializeDatabase, pool } = require("../server");

(async () => {
    try {
        await ensureDatabase();
        await initializeDatabase();
        const [rows] = await pool.query("SELECT 1 AS connected");
        if (rows[0].connected !== 1) throw new Error("Unexpected response from MySQL");
        console.log("MySQL connection successful; students table is ready.");
    } catch (error) {
        if (error.code === "ER_ACCESS_DENIED_ERROR") {
            console.error(`MySQL rejected ${process.env.DB_USER || "root"}@${process.env.DB_HOST || "localhost"}. Set the correct DB_USER and DB_PASSWORD in .env.`);
        } else {
            console.error("MySQL connection test failed:", error.message);
        }
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
})();
