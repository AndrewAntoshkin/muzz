const EMAIL_RE =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function normalizeEmail(raw: string) {
  return raw.trim().toLowerCase();
}

/** null, если адрес можно сохранить. Проверяем уже нормализованный вид. */
export function emailError(raw: string): string | null {
  const email = normalizeEmail(raw);
  if (!email) return "Укажите почту";
  if (email.length > 254) return "Слишком длинная почта";
  if (!EMAIL_RE.test(email)) return "Укажите корректную почту";
  return null;
}

export function canonicalEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (emailError(raw)) return null;
  return normalizeEmail(raw);
}
