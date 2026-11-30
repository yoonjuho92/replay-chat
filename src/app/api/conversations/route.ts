import { NextResponse } from "next/server";
import { all, newId, now, run } from "@/lib/db";
import { getSession } from "@/lib/session";

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "인증이 필요합니다." }, { status: 401 });

  const conversations = all<{ id: string; title: string; updated_at: string }>(
    "select id, title, updated_at from conversations where user_id = ? order by updated_at desc",
    session.userId,
  );

  return NextResponse.json({ conversations });
}

export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "인증이 필요합니다." }, { status: 401 });

  const conversation = { id: newId(), title: "새 대화", updated_at: now() };
  run(
    "insert into conversations (id, user_id, title, created_at, updated_at) values (?, ?, ?, ?, ?)",
    conversation.id,
    session.userId,
    conversation.title,
    conversation.updated_at,
    conversation.updated_at,
  );

  return NextResponse.json({ conversation });
}
