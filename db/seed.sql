-- 기본 계정. 앱이 DB 를 열 때마다 실행되지만, 이미 있는 아이디는 건드리지 않는다.
-- 그래서 나중에 /admin 에서 비밀번호를 바꿔도 되돌아가지 않는다.
-- 비밀번호 원문은 저장소에 두지 않고 bcrypt 해시만 둔다.
insert into users (id, username, password_hash, display_name, created_at)
values (
  lower(hex(randomblob(16))),
  '4040y',
  '$2b$10$xHzRGmWuYbUi230wLWRvmOb72odhqHHMsVVDr9/vcE5JCyhTbD6uG',
  null,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
)
on conflict (username) do nothing;
