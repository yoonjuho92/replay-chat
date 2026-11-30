-- 로컬 SQLite 스키마. 앱(src/lib/db.ts)과 계정 스크립트(scripts/create-user.mjs)가
-- DB 를 열 때마다 실행하므로, 모든 문장은 여러 번 돌려도 안전해야 한다.
-- id 는 uuid 문자열, 시각은 ISO 8601(UTC) 문자열로 앱에서 채운다.

create table if not exists users (
  id text primary key,
  username text not null unique,
  password_hash text not null,
  display_name text,
  created_at text not null
);

create table if not exists conversations (
  id text primary key,
  user_id text not null references users(id) on delete cascade,
  title text not null default '새 대화',
  created_at text not null,
  updated_at text not null
);
create index if not exists conversations_user_updated_idx
  on conversations (user_id, updated_at desc);

create table if not exists messages (
  id text primary key,
  conversation_id text not null references conversations(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null default '',
  created_at text not null
);
create index if not exists messages_conversation_created_idx
  on messages (conversation_id, created_at);

create table if not exists attachments (
  id text primary key,
  message_id text references messages(id) on delete cascade,
  conversation_id text references conversations(id) on delete cascade,
  user_id text not null references users(id) on delete cascade,
  -- data/uploads 아래의 상대 경로
  storage_path text not null,
  mime_type text not null,
  size_bytes integer,
  -- AI 가 그린 그림에 붙는 장면 이름. 사용자가 올린 사진은 비어 있다.
  caption text,
  created_at text not null
);
create index if not exists attachments_message_idx on attachments (message_id);
