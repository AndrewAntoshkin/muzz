import * as Sentry from "@sentry/nextjs";
import { headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { after, NextResponse } from "next/server";
import { reportError, requestIdFrom, userIdFromCookieHeader } from "@/lib/observability/server";

/**
 * Единые ответы API на ошибки: пользователь получает `{ error }` с понятным текстом,
 * а неожиданные сбои — 500 с общим текстом и `requestId`, по которому ошибку
 * можно найти в логах и Sentry.
 */

const GENERIC_MESSAGE = "Что-то пошло не так. Попробуйте ещё раз.";
const CYRILLIC = /[а-яё]/i;

type ErrorResponseOptions = {
  /** Метка для логов и Sentry, например `POST /api/files/sign`. */
  route: string;
  /** Текст ответа при 500. */
  message?: string;
  /** Дополнительные поля тела ответа, например пустой список для клиента. */
  body?: Record<string, unknown>;
};

/**
 * Ошибка, которую можно показать пользователю: обычный `Error` с русским текстом —
 * так в коде бросаются ошибки валидации и бизнес-правил. Ошибки библиотек и базы
 * (подклассы `Error`, системные ошибки с `code`) сюда не попадают.
 */
export function isUserFacingError(err: unknown): err is Error {
  return (
    err instanceof Error &&
    Object.getPrototypeOf(err) === Error.prototype &&
    !("code" in err) &&
    CYRILLIC.test(err.message)
  );
}

async function requestContext() {
  try {
    const h = await headers();
    return { requestId: requestIdFrom((name) => h.get(name)), userId: await userIdFromCookieHeader(h.get("cookie")) };
  } catch {
    return { requestId: requestIdFrom(() => null), userId: undefined };
  }
}

/** 500 без подробностей; сама ошибка уходит в лог и Sentry. */
export async function serverErrorResponse(err: unknown, { route, message = GENERIC_MESSAGE, body }: ErrorResponseOptions) {
  unstable_rethrow(err);
  const { requestId, userId } = await requestContext();
  reportError(err, { msg: "api request failed", tags: { route, requestId }, userId });
  if (Sentry.getClient()) after(() => Sentry.flush(2000));
  return NextResponse.json({ ...body, error: message, requestId }, { status: 500 });
}

/**
 * Ответ на ошибку из `catch` route handler'а: битый JSON → 400, ошибка для пользователя →
 * `status` (по умолчанию 400) с её текстом, всё остальное → `serverErrorResponse`.
 */
export async function errorResponse(err: unknown, options: ErrorResponseOptions & { status?: number }) {
  unstable_rethrow(err);
  if (err instanceof SyntaxError) {
    return NextResponse.json({ ...options.body, error: "Некорректный запрос" }, { status: 400 });
  }
  if (isUserFacingError(err)) {
    return NextResponse.json({ ...options.body, error: err.message }, { status: options.status ?? 400 });
  }
  return serverErrorResponse(err, options);
}
