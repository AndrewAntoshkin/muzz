import { NextResponse } from "next/server";
import { findUserById } from "@/lib/accounts";
import { clearSessionCookie, getSessionContext, setSessionCookie, toSessionUser } from "@/lib/auth";

export async function GET() {
  const ctx = await getSessionContext();
  if (!ctx) return NextResponse.json({ user: null }, { status: 401 });
  // База моргнула на проверке версии — не выпускаем новый токен, чтобы не оживить отозванную сессию.
  if (!ctx.confirmed) return NextResponse.json({ user: ctx.user });
  try {
    const row = await findUserById(ctx.user.id);
    if (!row || row.tokenVersion !== ctx.tokenVersion) {
      await clearSessionCookie();
      return NextResponse.json({ user: null }, { status: 401 });
    }
    const user = toSessionUser(row);
    await setSessionCookie(user, row.tokenVersion);
    return NextResponse.json({ user });
  } catch {
    return NextResponse.json({ user: ctx.user });
  }
}
