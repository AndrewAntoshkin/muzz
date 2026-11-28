import { NextResponse } from "next/server";
import { registerUser } from "@/lib/accounts";
import { serverErrorResponse } from "@/lib/api-error";
import { sendInitialVerification } from "@/lib/account-security";
import { publicAppUrl } from "@/lib/app-url";
import { setSessionCookie } from "@/lib/auth";
import { verifyCaptcha } from "@/lib/captcha";
import { EmailTakenError } from "@/lib/email-claims";
import { canonicalEmail } from "@/lib/email-address";
import { registrationEnabled } from "@/lib/env";
import { generatePassword } from "@/lib/identity";
import { clientIp, limitOr429 } from "@/lib/rate-limit";
import { parseRole } from "@/lib/roles";

export async function POST(req: Request) {
  if (!registrationEnabled()) {
    return NextResponse.json({ error: "Регистрация временно закрыта" }, { status: 503 });
  }
  const ip = clientIp(req);
  const limited =
    (await limitOr429({ bucket: "register:ip:10m", id: ip, max: 5, windowSec: 600 })) ??
    (await limitOr429({ bucket: "register:ip:day", id: ip, max: 30, windowSec: 86400 }));
  if (limited) return limited;

  try {
    const body = (await req.json()) as {
      firstName?: string;
      lastName?: string;
      email?: string;
      role?: string;
      captcha?: string;
      /** Honeypot: человек это поле не видит и не заполняет. */
      website?: string;
    };
    if (body.website) {
      // Бот: ничего не создаём и не объясняем, почему.
      return NextResponse.json({ error: "Не удалось зарегистрироваться" }, { status: 400 });
    }
    if (!(await verifyCaptcha(body.captcha, ip))) {
      return NextResponse.json({ error: "Подтвердите, что вы не робот" }, { status: 400 });
    }
    const firstName = (body.firstName || "").trim();
    const lastName = (body.lastName || "").trim();
    const role = parseRole(body.role);
    if (!firstName || !lastName) {
      return NextResponse.json({ error: "Укажите имя и фамилию" }, { status: 400 });
    }
    if (!canonicalEmail(body.email)) {
      return NextResponse.json({ error: "Укажите корректную почту" }, { status: 400 });
    }
    const password = generatePassword();
    const created = await registerUser({ firstName, lastName, role, password, email: body.email || "" });
    await setSessionCookie(created.user, created.tokenVersion);
    let emailSent = false;
    try {
      emailSent = await sendInitialVerification(created.user.id, publicAppUrl(req));
    } catch (mailErr) {
      console.error("register verification email failed", mailErr);
    }
    return NextResponse.json({
      user: created.user,
      login: created.login,
      password: created.password,
      email: created.email,
      emailSent,
    });
  } catch (err) {
    const message = err instanceof EmailTakenError ? err.message : err instanceof Error ? err.message : "";
    const known = ["Укажите ", "Слишком ", "Некорректная роль", "Не удалось создать логин", "Эта почта"];
    if (known.some((k) => message.startsWith(k))) {
      return NextResponse.json({ error: message }, { status: 400 });
    }
    return serverErrorResponse(err, { route: "POST /api/auth/register", message: "Ошибка регистрации. Попробуйте ещё раз." });
  }
}
