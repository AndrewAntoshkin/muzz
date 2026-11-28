/**
 * Чистка персональных данных и секретов перед отправкой наружу (Sentry, логи):
 * пароли, токены, cookie, email, значения параметров SQL-запросов.
 * Работает в браузере, Node.js и Edge.
 */

export const FILTERED = "[Filtered]";

const SENSITIVE_KEY =
  /passw(or)?d|^pass$|pwd|secret|token|authorization|cookie|session|jwt|credential|signature|api[-_]?key|private[-_]?key|e-?mail|phone|captcha/i;

const SENSITIVE_PARAM = "token|secret|pass|pwd|sig|credential|key|code|auth|session|jwt|otp|email|login";

const STRING_RULES: [RegExp, string][] = [
  // Drizzle вписывает значения параметров прямо в текст ошибки: `Failed query: …\nparams: …`.
  [/(\nparams: )[\s\S]*?(?=\n\s+at |$)/g, `$1${FILTERED}`],
  [/\b(Bearer|Basic|bearer)\s+[\w~+/.=-]{8,}/g, `$1 ${FILTERED}`],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, FILTERED],
  [/\b([a-z][\w+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi, `$1${FILTERED}@`],
  [new RegExp(`([?&;](?:[\\w.-]*?)(?:${SENSITIVE_PARAM})[\\w.-]*=)[^&#\\s"']*`, "gi"), `$1${FILTERED}`],
  [/\b([\w.-]*(?:token|secret|passw(?:or)?d|pwd|api[-_]?key|private[-_]?key|jwt|credential)[\w.-]*=)[^\s&#"',;]+/gi, `$1${FILTERED}`],
  [/("[\w-]*(?:password|passwd|pwd|token|secret|email|authorization)[\w-]*"\s*:\s*)"(?:[^"\\]|\\.)*"/gi, `$1"${FILTERED}"`],
  [/[\w.%+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi, "[email]"],
];

const MAX_DEPTH = 12;

export function scrubString(value: string): string {
  let out = value;
  for (const [pattern, replacement] of STRING_RULES) out = out.replace(pattern, replacement);
  return out;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isSensitiveValue(value: unknown) {
  return value !== null && value !== undefined && value !== "" && typeof value !== "boolean";
}

/** Копия значения без секретов: чувствительные ключи → `[Filtered]`, строки проходят `scrubString`. */
export function scrub<T>(value: T, depth = 0): T {
  if (typeof value === "string") return scrubString(value) as T;
  if (depth >= MAX_DEPTH) return value;
  if (Array.isArray(value)) return value.map((item) => scrub(item, depth + 1)) as T;
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = SENSITIVE_KEY.test(key) && isSensitiveValue(item) ? FILTERED : scrub(item, depth + 1);
  }
  return out as T;
}

/** Для `beforeSend`: чистит событие Sentry целиком, служебные данные SDK оставляет как есть. */
export function scrubEvent<E extends { sdkProcessingMetadata?: unknown }>(event: E): E {
  const { sdkProcessingMetadata, ...rest } = event;
  const clean = scrub(rest) as E;
  if (sdkProcessingMetadata !== undefined) clean.sdkProcessingMetadata = sdkProcessingMetadata;
  return clean;
}
