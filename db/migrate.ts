import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { createDatabasePool, loadDatabaseEnvironment } from "./config.ts";

async function migrate() {
  const directory = new URL("./migrations/", import.meta.url);
  const files = (await readdir(directory)).filter(name => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort();
  if (!files.length || new Set(files.map(name => name.slice(0, 3))).size !== files.length) {
    throw new Error("Expected uniquely numbered SQL migrations.");
  }
  loadDatabaseEnvironment();
  const pool = createDatabasePool(true);
  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(800250001)");
      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          filename text PRIMARY KEY,
          checksum text NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT now()
        )
      `);
      const { rows } = await client.query<{ filename: string; checksum: string }>("SELECT filename, checksum FROM schema_migrations");
      const applied = new Map(rows.map(row => [row.filename, row.checksum]));
      for (const filename of applied.keys()) {
        if (!files.includes(filename)) throw new Error("Applied migration file missing: " + filename);
      }
      const pending: string[] = [];
      for (const filename of files) {
        const sql = (await readFile(new URL(filename, directory), "utf8")).replace(/\r\n/g, "\n");
        const checksum = createHash("sha256").update(sql).digest("hex");
        if (applied.has(filename)) {
          if (applied.get(filename) !== checksum) throw new Error("Applied migration was modified: " + filename);
          continue;
        }
        if (rows.some(row => row.filename > filename)) throw new Error("Migration is out of order: " + filename);
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)", [filename, checksum]);
        pending.push(filename);
      }
      await client.query("COMMIT");
      console.log(pending.length ? "Applied " + pending.join(", ") : "Database is up to date.");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

migrate().catch((error: unknown) => {
  console.error("Migration failed:", error instanceof Error ? error.message : "Unexpected error");
  process.exitCode = 1;
});
