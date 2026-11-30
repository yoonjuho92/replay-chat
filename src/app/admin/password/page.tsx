import { all } from "@/lib/db";
import AdminPasswordForm from "@/components/AdminPasswordForm";

export default async function AdminPasswordPage() {
  // 여기 오기 전에 admin layout 이 이미 관리자인지 확인했다.
  const users = all<{ id: string; username: string }>(
    "select id, username from users order by created_at asc",
  );

  return <AdminPasswordForm users={users.map((u) => ({ id: u.id, username: u.username }))} />;
}
