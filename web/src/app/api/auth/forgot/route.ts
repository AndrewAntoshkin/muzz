import { NextResponse } from "next/server";
import { requestPasswordReset } from "@/lib/account-security";
import { publicAppUrl } from "@/lib/app-url";
import { verifyCaptcha } from "@/lib/captcha";
import { createEmailProvider } from "@/lib/email";
import { canonicalEmail } from "@/lib/email-address";
import { clientIp, limitOr429 } from "@/lib/rate-limit";

const ACK = { ok: true as const };

export async function POST(req: Request) {
  try {
    createEmailProvider();
    publicAppUrl(req);
  } catch (err) {
    console.error("password reset mail is not configured", err);
    return NextResponse.json({ error: "Почта временно недоступна. Попробуйте позже." }, { status: 503 });
  }

  const ip = clientIp(req);
  const limitedIp = await limitOr429({ bucket: "forgot:ip", id: ip, max: 10, windowSec: 900 });
  if (limitedIp) return limitedIp;

  try {
    const body = (await req.json()) as { email?: string; captcha?: string; website?: string };
    if (body.website) return NextResponse.json(ACK);
    if (!(await verifyCaptcha(body.captcha, ip))) {
      return NextResponse.json({ error: "Подтвердите, что вы не робот" }, { status: 400 });
    }
    const email = canonicalEmail(body.email);
    if (!email) {
      return NextResponse.json({ error: "Укажите корректную почту" }, { status: 400 });
    }
    const limitedEmail = await limitOr429({ bucket: "forgot:email", id: email, max: 5, windowSec: 3600 });
    if (limitedEmail) return limitedEmail;

    try {
      await requestPasswordReset(email, publicAppUrl(req));
    } catch (err) {
      // Тот же ответ, что и для неизвестной почты: по статусу нельзя понять, есть ли аккаунт.
      console.error("password reset email failed", err);
    }
    return NextResponse.json(ACK);
  } catch (err) {
    console.error("forgot password failed", err);
    return NextResponse.json({ error: "Не удалось отправить письмо. Попробуйте позже." }, { status: 500 });
  }
}
