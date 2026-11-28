import { NextResponse } from "next/server";
import { emailStatus, setAccountEmail } from "@/lib/account-security";
import { publicAppUrl } from "@/lib/app-url";
import { getSession } from "@/lib/auth";
import { EmailTakenError } from "@/lib/email-claims";
import { clientIp, limitOr429 } from "@/lib/rate-limit";

function knownEmailError(err: unknown) {
  if (err instanceof EmailTakenError) return err.message;
  const message = err instanceof Error ? err.message : "";
  if (message.startsWith("Укажите") || message.startsWith("Слишком") || message.startsWith("Эта почта") || message.startsWith("Аккаунт")) {
    return message;
  }
  return null;
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const status = await emailStatus(session.id);
  if (!status) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(status);
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const limited =
    (await limitOr429({ bucket: "email:user", id: session.id, max: 8, windowSec: 3600 })) ??
    (await limitOr429({ bucket: "email:ip", id: clientIp(req), max: 20, windowSec: 3600 }));
  if (limited) return limited;

  try {
    const body = (await req.json()) as { email?: string };
    const status = await setAccountEmail(session.id, body.email, publicAppUrl(req));
    return NextResponse.json(status);
  } catch (err) {
    const message = knownEmailError(err);
    if (message) return NextResponse.json({ error: message }, { status: 400 });
    console.error("email change failed", err);
    return NextResponse.json({ error: "Не удалось сохранить почту" }, { status: 500 });
  }
}
