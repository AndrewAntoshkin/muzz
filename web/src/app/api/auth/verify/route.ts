import { NextResponse } from "next/server";
import { confirmEmail } from "@/lib/account-security";
import { clientIp, limitOr429 } from "@/lib/rate-limit";

export async function POST(req: Request) {
  const limited = await limitOr429({ bucket: "verify:ip", id: clientIp(req), max: 30, windowSec: 900 });
  if (limited) return limited;

  try {
    const body = (await req.json()) as { token?: string };
    const ok = await confirmEmail(body.token || "");
    if (!ok) {
      return NextResponse.json(
        { error: "Ссылка недействительна или устарела. Запросите новую в настройках." },
        { status: 400 },
      );
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("email verify failed", err);
    return NextResponse.json({ error: "Не удалось подтвердить почту" }, { status: 500 });
  }
}
