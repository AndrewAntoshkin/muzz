import { sql, type AnyColumn, type SQL } from "drizzle-orm";
import { badRequest } from "./http";

export const DEFAULT_PAGE = 24;
export const MAX_PAGE = 100;

/**
 * Позиция в выдаче, отсортированной по (created_at DESC, id DESC). `ts` — timestamptz в текстовом виде
 * Postgres (`created_at::text`): в JS Date теряются микросекунды, и курсор пропускал бы строки.
 */
export type Cursor = { ts: string; id: string };

export function parseLimit(value: string | null, fallback = DEFAULT_PAGE) {
  if (value === null || value === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw badRequest("limit: нужно целое число от 1");
  return Math.min(n, MAX_PAGE);
}

export function encodeCursor(c: Cursor) {
  return Buffer.from(JSON.stringify([c.ts, c.id])).toString("base64url");
}

const PG_TIMESTAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?([+-]\d{2}(:?\d{2})?|Z)?$/;

export function decodeCursor(value: string | null): Cursor | null {
  if (!value) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    throw badRequest("cursor: неверный формат");
  }
  if (
    !Array.isArray(parsed) ||
    typeof parsed[0] !== "string" ||
    typeof parsed[1] !== "string" ||
    !PG_TIMESTAMP.test(parsed[0]) ||
    !parsed[1] ||
    parsed[1].length > 160
  ) {
    throw badRequest("cursor: неверный формат");
  }
  return { ts: parsed[0], id: parsed[1] };
}

/** Строки строго «ниже» курсора при сортировке (ts DESC, id DESC). Сравнение кортежей идёт по тому же индексу. */
export function beforeCursor(ts: AnyColumn | SQL, id: AnyColumn | SQL, cursor: Cursor | null): SQL | undefined {
  if (!cursor) return undefined;
  return sql`(${ts}, ${id}) < (${cursor.ts}::timestamptz, ${cursor.id})`;
}

export function tsText(col: AnyColumn | SQL) {
  return sql<string>`${col}::text`;
}

/** Из `limit + 1` строк собирает страницу: лишняя строка означает, что дальше ещё есть. */
export function cut<T>(rows: T[], limit: number, cursorOf: (row: T) => Cursor) {
  const more = rows.length > limit;
  const items = more ? rows.slice(0, limit) : rows;
  return { items, nextCursor: more && items.length ? encodeCursor(cursorOf(items[items.length - 1])) : null };
}

export function uniq<T>(values: Iterable<T>) {
  return [...new Set(values)];
}
