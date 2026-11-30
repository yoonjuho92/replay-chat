import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { one, run } from "@/lib/db";
import { guardAdmin } from "@/lib/admin";

const MIN_LENGTH = 4;

/**
 * 관리자가 아무 사용자의 비밀번호나 새로 정한다. 지금 쓰는 비밀번호는 묻지 않는다.
 * 그래서 이 라우트는 관리자인지부터 확인해야 한다.
 */
export async function POST(req: Request) {
  const guard = await guardAdmin();
  if (!guard.ok) {
    return NextResponse.json(
      { error: guard.reason === "anonymous" ? "인증이 필요합니다." : "권한이 없습니다." },
      { status: guard.reason === "anonymous" ? 401 : 403 },
    );
  }

  const { userId, newPassword } = await req.json();

  if (typeof userId !== "string" || typeof newPassword !== "string") {
    return NextResponse.json({ error: "사용자와 새 비밀번호를 골라주세요." }, { status: 400 });
  }
  if (newPassword.length < MIN_LENGTH) {
    return NextResponse.json(
      { error: `새 비밀번호는 ${MIN_LENGTH}자 이상이어야 합니다.` },
      { status: 400 },
    );
  }

  const user = one<{ id: string; username: string }>(
    "select id, username from users where id = ?",
    userId,
  );

  if (!user) {
    return NextResponse.json({ error: "그런 사용자가 없습니다." }, { status: 404 });
  }

  run("update users set password_hash = ? where id = ?", await bcrypt.hash(newPassword, 10), user.id);

  return NextResponse.json({ ok: true, username: user.username });
}
