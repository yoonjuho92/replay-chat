// 로컬 DB 에 로그인 계정을 만든다. 같은 아이디가 있으면 비밀번호(와 이름)를 새로 정한다.
//   npm run user -- <아이디> <비밀번호> [이름]
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import bcrypt from "bcryptjs";

const [username, password, displayName] = process.argv.slice(2);
if (!username || !password) {
  console.error("사용법: npm run user -- <아이디> <비밀번호> [이름]");
  process.exit(1);
}

const dataDir = path.resolve(process.env.DATA_DIR ?? "data");
fs.mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(path.join(dataDir, "replay.db"));
db.exec("pragma journal_mode = wal; pragma foreign_keys = on;");
db.exec(fs.readFileSync(path.join("db", "schema.sql"), "utf8"));

const hash = bcrypt.hashSync(password, 10);
db.prepare(
  `insert into users (id, username, password_hash, display_name, created_at)
   values (?, ?, ?, ?, ?)
   on conflict (username) do update set
     password_hash = excluded.password_hash,
     display_name = coalesce(excluded.display_name, users.display_name)`,
).run(crypto.randomUUID(), username, hash, displayName ?? null, new Date().toISOString());

const user = db.prepare("select id, username, display_name from users where username = ?").get(username);
console.log("계정 준비 완료:", { ...user });
