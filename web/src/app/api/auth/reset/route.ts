import { NextResponse } from "next/server";
import { resetPassword } from "@/lib/account-security";
import { setSessionCookie, toSessionUser } from "@/lib/auth";
import { clientIp, limitOr429 } from "@/lib/rate-limit";

const INVALID = { error: "Ссылка недействительна или устарела. Запросите новую." };

export async function POST(req: Request) {
  const limited = await limitOr429({ bucket: "reset:ip", id: clientIp(req), max: 30, windowSec: 900 });
  if (limited) return limited;

  try {
    const body = (await req.json()) as { token?: string; password?: string; confirm?: string };
    const password = (body.password || "").slice(0, 200);
    const confirm = (body.confirm || "").slice(0, 200);
    if (!password || password !== confirm) {
      return NextResponse.json({ error: "Пароли не совпадают" }, { status: 400 });
    }
    const updated = await resetPassword(body.token, password);
    if (!updated) return NextResponse.json(INVALID, { status: 400 });
    await setSessionCookie(toSessionUser(updated), Number(updated.tokenVersion));
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message.startsWith("Пароль") || message.startsWith("Укажите")) {
      return NextResponse.json({ error: message }, { status: 400 });
    }
    console.error("password reset failed", err);
    return NextResponse.json({ error: "Не удалось сохранить пароль" }, { status: 500 });
  }
}
