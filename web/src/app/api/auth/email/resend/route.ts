import { NextResponse } from "next/server";
import { resendVerification } from "@/lib/account-security";
import { publicAppUrl } from "@/lib/app-url";
import { getSession } from "@/lib/auth";
import { clientIp, limitOr429 } from "@/lib/rate-limit";

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const limited =
    (await limitOr429({ bucket: "email-resend:user", id: session.id, max: 5, windowSec: 3600 })) ??
    (await limitOr429({ bucket: "email-resend:ip", id: clientIp(req), max: 20, windowSec: 3600 }));
  if (limited) return limited;

  try {
    const status = await resendVerification(session.id, publicAppUrl(req));
    return NextResponse.json(status);
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message === "Почта уже подтверждена" || message === "Аккаунт не найден") {
      return NextResponse.json({ error: message }, { status: 400 });
    }
    console.error("resend verification failed", err);
    return NextResponse.json({ error: "Не удалось отправить письмо" }, { status: 500 });
  }
}
