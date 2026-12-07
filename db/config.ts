import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
export { createDatabasePool } from "./pool.ts";

export function loadDatabaseEnvironment() {
  for (const file of [".env.local", ".env"]) {
    if (existsSync(file)) loadEnvFile(file);
  }
}

