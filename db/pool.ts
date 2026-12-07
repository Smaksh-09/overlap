import pg from "pg";

export function createDatabasePool(forMaintenance = false) {
  const connectionString = (forMaintenance && process.env.DATABASE_DIRECT_URL) || process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Set DATABASE_URL before connecting to PostgreSQL.");
  return new pg.Pool({
    connectionString,
    max: forMaintenance ? 1 : 4,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 5000,
    statement_timeout: 20000,
  });
}
