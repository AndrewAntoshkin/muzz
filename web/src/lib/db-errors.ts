/** Имя unique-constraint из ошибки Postgres, включая обёртки drizzle. */
export function uniqueConstraint(err: unknown): string | null {
  let cur: unknown = err;
  for (let i = 0; i < 6 && cur && typeof cur === "object"; i++) {
    const rec = cur as { code?: string; constraint_name?: string; constraint?: string; cause?: unknown };
    if (rec.code === "23505") return rec.constraint_name || rec.constraint || "unique";
    cur = rec.cause;
  }
  return null;
}

export function isUniqueViolation(err: unknown) {
  return uniqueConstraint(err) !== null;
}

/** Конфликт почты: столбец users.email / pending_email или таблица email_claims. */
export function isEmailConflict(err: unknown) {
  const name = uniqueConstraint(err);
  if (!name) return false;
  return name.includes("email") || name === "email_claims_pkey";
}
