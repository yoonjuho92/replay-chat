import "server-only";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

/**
 * 로컬 SQLite DB. 파일 하나(data/replay.db)라 따로 띄울 서버가 없다.
 * 브라우저는 DB 를 직접 만지지 못하고, 모든 접근은 route handler·서버 컴포넌트에서만 일어난다.
 */
export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? path.join(process.cwd(), "data"));

function open() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(path.join(DATA_DIR, "replay.db"));
  db.exec("pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 5000;");
  for (const file of ["schema.sql", "seed.sql"]) {
    db.exec(fs.readFileSync(path.join(process.cwd(), "db", file), "utf8"));
  }
  return db;
}

// dev 서버는 모듈을 다시 읽을 때마다 연결을 새로 열지 않도록 전역에 붙여 둔다.
const g = globalThis as unknown as { __replayDb?: DatabaseSync };
export const db = (g.__replayDb ??= open());

export function one<T>(sql: string, ...params: SQLInputValue[]): T | null {
  return (db.prepare(sql).get(...params) as T | undefined) ?? null;
}

export function all<T>(sql: string, ...params: SQLInputValue[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}

export function run(sql: string, ...params: SQLInputValue[]) {
  return db.prepare(sql).run(...params);
}

/** `in (…)` 자리에 넣을 물음표 목록. 빈 배열이면 아무것도 맞지 않게 한다. */
export function placeholders(values: unknown[]) {
  return values.length > 0 ? values.map(() => "?").join(", ") : "null";
}

export const newId = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
