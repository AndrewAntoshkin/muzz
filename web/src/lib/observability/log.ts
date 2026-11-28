import { scrub, scrubString } from "./scrub";

/**
 * Структурированные серверные логи: одна JSON-строка на событие в проде
 * (Vercel, Yandex Cloud Logging, Loki и т.п. парсят её как есть), читаемый текст в разработке.
 * `LOG_LEVEL` — debug | info | warn | error (по умолчанию info), `LOG_FORMAT` — json | pretty.
 */

type Level = "debug" | "info" | "warn" | "error";

/** Поля записи; ошибку передавайте в `err` — она будет разобрана и очищена. */
export type LogFields = Record<string, unknown>;

const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function minLevel() {
  const raw = process.env.LOG_LEVEL?.toLowerCase();
  return raw && raw in LEVELS ? LEVELS[raw as Level] : LEVELS.info;
}

function jsonFormat() {
  const format = process.env.LOG_FORMAT?.toLowerCase();
  if (format === "json") return true;
  if (format === "pretty") return false;
  return process.env.NODE_ENV === "production";
}

/** Ошибка → обычный объект: имя, текст, код, digest, стек и причина — без секретов. */
export function serializeError(err: unknown, depth = 0): unknown {
  if (!(err instanceof Error)) return scrub(err);
  const e = err as Error & { code?: unknown; digest?: unknown };
  const out: Record<string, unknown> = { name: e.name, message: scrubString(e.message) };
  if (typeof e.code === "string" || typeof e.code === "number") out.code = e.code;
  if (typeof e.digest === "string") out.digest = e.digest;
  if (e.stack) out.stack = scrubString(e.stack);
  if (e.cause !== undefined && depth < 3) out.cause = serializeError(e.cause, depth + 1);
  return out;
}

function stringify(value: unknown) {
  try {
    return JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
  } catch {
    return '"[unserializable]"';
  }
}

function errorText(err: unknown): string {
  if (!err || typeof err !== "object") return stringify(err);
  const { stack, message, cause } = err as { stack?: unknown; message?: unknown; cause?: unknown };
  const text = String(stack ?? message);
  return cause ? `${text}\nCaused by: ${errorText(cause)}` : text;
}

function pretty(entry: LogFields) {
  const { level, time, msg, err, ...rest } = entry;
  const head = `${String(time).slice(11, 23)} ${String(level).toUpperCase().padEnd(5)} ${String(msg)}`;
  const fields = Object.entries(rest)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${typeof value === "string" ? value : stringify(value)}`);
  const line = [head, ...fields].join(" ");
  return err === undefined ? line : `${line}\n${errorText(err)}`;
}

function write(level: Level, msg: string, fields?: LogFields) {
  if (LEVELS[level] < minLevel()) return;
  const { err, ...rest } = fields ?? {};
  const entry: LogFields = { level, time: new Date().toISOString(), msg: scrubString(msg), ...scrub(rest) };
  if (err !== undefined) entry.err = serializeError(err);
  const line = jsonFormat() ? stringify(entry) : pretty(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const log = {
  debug: (msg: string, fields?: LogFields) => write("debug", msg, fields),
  info: (msg: string, fields?: LogFields) => write("info", msg, fields),
  warn: (msg: string, fields?: LogFields) => write("warn", msg, fields),
  error: (msg: string, fields?: LogFields) => write("error", msg, fields),
};
