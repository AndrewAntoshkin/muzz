import { NextResponse } from "next/server";
import { changePassword } from "@/lib/account-security";
import { getSession, setSessionCookie, toSessionUser } from "@/lib/auth";
import { limitOr429 } from "@/lib/rate-limit";

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const limited = await limitOr429({ bucket: "password:user", id: session.id, max: 10, windowSec: 900 });
  if (limited) return limited;

  try {
    const body = (await req.json()) as { currentPassword?: string; newPassword?: string; confirm?: string };
    const currentPassword = (body.currentPassword || "").slice(0, 200);
    const newPassword = (body.newPassword || "").slice(0, 200);
    const confirm = (body.confirm || "").slice(0, 200);
    if (!currentPassword || !newPassword) {
      return NextResponse.json({ error: "Укажите текущий и новый пароль" }, { status: 400 });
    }
    if (newPassword !== confirm) {
      return NextResponse.json({ error: "Пароли не совпадают" }, { status: 400 });
    }
    const updated = await changePassword(session.id, currentPassword, newPassword);
    await setSessionCookie(toSessionUser(updated), Number(updated.tokenVersion));
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (
      message.startsWith("Пароль") ||
      message.startsWith("Укажите") ||
      message.startsWith("Неверный") ||
      message.startsWith("Новый") ||
      message.startsWith("Аккаунт")
    ) {
      return NextResponse.json({ error: message }, { status: 400 });
    }
    console.error("password change failed", err);
    return NextResponse.json({ error: "Не удалось сменить пароль" }, { status: 500 });
  }
}
