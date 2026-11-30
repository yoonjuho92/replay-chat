import { NextResponse } from "next/server";
import { all, one, placeholders, run } from "@/lib/db";
import { signImage } from "@/lib/storage";
import { getSession } from "@/lib/session";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "인증이 필요합니다." }, { status: 401 });

  const { id } = await params;

  // 남의 대화를 id 만 알아내서 열어보지 못하도록 소유자를 먼저 확인한다.
  const conversation = one<{ id: string; title: string }>(
    "select id, title from conversations where id = ? and user_id = ?",
    id,
    session.userId,
  );

  if (!conversation) {
    return NextResponse.json({ error: "대화를 찾을 수 없습니다." }, { status: 404 });
  }

  const messages = all<{ id: string; role: string; content: string }>(
    "select id, role, content from messages where conversation_id = ? order by created_at, rowid",
    id,
  );
  const ids = messages.map((m) => m.id);
  const attachments = all<{
    id: string;
    message_id: string;
    storage_path: string;
    caption: string | null;
  }>(
    `select id, message_id, storage_path, caption from attachments
      where message_id in (${placeholders(ids)}) order by created_at, rowid`,
    ...ids,
  );

  const withImages = messages.map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    images: attachments
      .filter((a) => a.message_id === m.id)
      .map((a) => ({ id: a.id, url: signImage(a.storage_path), caption: a.caption })),
  }));

  return NextResponse.json({ conversation, messages: withImages });
}

export async function DELETE(_req: Request, { params }: Params) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "인증이 필요합니다." }, { status: 401 });

  const { id } = await params;
  run("delete from conversations where id = ? and user_id = ?", id, session.userId);
  return NextResponse.json({ ok: true });
}
