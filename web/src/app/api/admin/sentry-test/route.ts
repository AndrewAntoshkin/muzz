import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/access";
import { getSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Проверка мониторинга после деплоя: бросает тестовую ошибку, она должна появиться в логах и Sentry. */
export async function GET() {
  const me = await getSession();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isAdmin(me)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  throw new Error("Sentry test error: triggered from /api/admin/sentry-test");
}
