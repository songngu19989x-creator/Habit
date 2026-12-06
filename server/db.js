import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const configuredPath = process.env.SQLITE_DB_PATH || "./data/habit-tracker.sqlite";
export const databasePath = isAbsolute(configuredPath)
  ? configuredPath
  : resolve(process.cwd(), configuredPath);

mkdirSync(dirname(databasePath), { recursive: true });
export const db = new DatabaseSync(databasePath);
db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
db.exec(`
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
`);

const migrationPath = resolve(process.cwd(), "database/migrations/0001_initial_schema.sql");
const migration = readFileSync(migrationPath, "utf8");
const migrationVersion = "001_initial_schema";
if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version = ?").get(migrationVersion)) {
  db.exec("BEGIN");
  try {
    db.exec(migration);
    db.prepare("INSERT INTO schema_migrations (version) VALUES (?)").run(migrationVersion);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function newId() {
  return randomUUID();
}
