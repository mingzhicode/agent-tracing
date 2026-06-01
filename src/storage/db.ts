import Database from 'better-sqlite3';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { SCHEMA_SQL } from '../ingestion/schema.js';

const DATA_DIR = join(homedir(), '.agent-tracing');
const DB_PATH = join(DATA_DIR, 'tracing.db');

let _db: Database.Database | null = null;

export function getDataDir(): string {
  return DATA_DIR;
}

export function getDb(): Database.Database {
  if (_db) return _db;

  mkdirSync(DATA_DIR, { recursive: true });
  _db = new Database(DB_PATH);
  _db.pragma('journal_mode = WAL');
  _db.pragma('busy_timeout = 5000');
  _db.exec(SCHEMA_SQL);

  return _db;
}

export function closeDb(): void {
  if (_db) {
    _db.close();
    _db = null;
  }
}
