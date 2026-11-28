import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { authTokens, users } from "@/db/schema";
import { findUserById } from "@/lib/accounts";
import { hashAuthToken, newAuthToken, readPresentedToken } from "@/lib/auth-tokens";
import { hashPassword, verifyPassword } from "@/lib/auth";
import { claimEmail, releaseEmail } from "@/lib/email-claims";
import { canonicalEmail, emailError } from "@/lib/email-address";
import { sendEmail } from "@/lib/email";
import { passwordResetEmail, verificationEmail } from "@/lib/email/templates";
import { newId } from "@/lib/identity";
import { passwordError } from "@/lib/password-policy";

const VERIFY_TTL_MS = 48 * 60 * 60 * 1000;
const RESET_TTL_MS = 30 * 60 * 1000;

export type EmailStatus = {
  email: string | null;
  verified: boolean;
  pendingEmail: string | null;
  emailSent?: boolean;
  unchanged?: boolean;
};

type TokenKind = "verify" | "reset";

function statusOf(row: {
  email: string | null;
  emailVerifiedAt: Date | null;
  pendingEmail: string | null;
}, extra?: Pick<EmailStatus, "emailSent" | "unchanged">): EmailStatus {
  return {
    email: row.email,
    verified: Boolean(row.emailVerifiedAt),
    pendingEmail: row.pendingEmail,
    ...extra,
  };
}

async function issueToken(userId: string, kind: TokenKind, email: string, ttlMs: number) {
  const raw = newAuthToken();
  const tokenHash = hashAuthToken(raw);
  const expiresAt = new Date(Date.now() + ttlMs);
  await db.transaction(async (tx) => {
    await tx
      .update(authTokens)
      .set({ usedAt: new Date() })
      .where(and(eq(authTokens.userId, userId), eq(authTokens.kind, kind), isNull(authTokens.usedAt)));
    await tx.insert(authTokens).values({
      id: newId("atk"),
      userId,
      kind,
      tokenHash,
      email,
      expiresAt,
    });
  });
  return raw;
}

async function sendVerify(userId: string, email: string, origin: string) {
  const raw = await issueToken(userId, "verify", email, VERIFY_TTL_MS);
  const url = `${origin}/auth/verify?token=${encodeURIComponent(raw)}`;
  try {
    await sendEmail(verificationEmail({ to: email, url }));
    return true;
  } catch (err) {
    console.error("verification email failed", err);
    return false;
  }
}

export async function emailStatus(userId: string): Promise<EmailStatus | null> {
  const user = await findUserById(userId);
  if (!user) return null;
  return statusOf(user);
}

export async function sendInitialVerification(userId: string, origin: string) {
  const user = await findUserById(userId);
  if (!user?.email || user.emailVerifiedAt) return false;
  return sendVerify(userId, user.email, origin);
}

export async function setAccountEmail(userId: string, rawEmail: unknown, origin: string): Promise<EmailStatus> {
  if (typeof rawEmail !== "string") throw new Error("Укажите почту");
  const problem = emailError(rawEmail);
  if (problem) throw new Error(problem);
  const email = canonicalEmail(rawEmail);
  if (!email) throw new Error("Укажите почту");
  const user = await findUserById(userId);
  if (!user) throw new Error("Аккаунт не найден");

  if (user.email === email) {
    if (user.pendingEmail) {
      await db.transaction(async (tx) => {
        await releaseEmail(tx, user.pendingEmail!, userId);
        await tx.update(users).set({ pendingEmail: null }).where(eq(users.id, userId));
        await tx
          .update(authTokens)
          .set({ usedAt: new Date() })
          .where(and(eq(authTokens.userId, userId), eq(authTokens.kind, "verify"), isNull(authTokens.usedAt)));
      });
    }
    if (user.emailVerifiedAt) {
      return statusOf({ email, emailVerifiedAt: user.emailVerifiedAt, pendingEmail: null }, { emailSent: false, unchanged: !user.pendingEmail });
    }
    const emailSent = await sendVerify(userId, email, origin);
    return statusOf({ email, emailVerifiedAt: null, pendingEmail: null }, { emailSent, unchanged: false });
  }

  if (user.pendingEmail === email) {
    const emailSent = await sendVerify(userId, email, origin);
    return statusOf(user, { emailSent, unchanged: false });
  }

  const keepVerified = Boolean(user.email && user.emailVerifiedAt);
  await db.transaction(async (tx) => {
    await claimEmail(tx, email, userId);
    if (keepVerified) {
      if (user.pendingEmail && user.pendingEmail !== email) await releaseEmail(tx, user.pendingEmail, userId);
      await tx.update(users).set({ pendingEmail: email }).where(eq(users.id, userId));
    } else {
      if (user.email && user.email !== email) await releaseEmail(tx, user.email, userId);
      if (user.pendingEmail && user.pendingEmail !== email) await releaseEmail(tx, user.pendingEmail, userId);
      await tx
        .update(users)
        .set({ email, emailVerifiedAt: null, pendingEmail: null })
        .where(eq(users.id, userId));
    }
  });

  const emailSent = await sendVerify(userId, email, origin);
  if (keepVerified) {
    return statusOf({ email: user.email, emailVerifiedAt: user.emailVerifiedAt, pendingEmail: email }, { emailSent, unchanged: false });
  }
  return statusOf({ email, emailVerifiedAt: null, pendingEmail: null }, { emailSent, unchanged: false });
}

export async function resendVerification(userId: string, origin: string): Promise<EmailStatus> {
  const user = await findUserById(userId);
  if (!user) throw new Error("Аккаунт не найден");
  const target = user.pendingEmail || (!user.emailVerifiedAt ? user.email : null);
  if (!target) throw new Error("Почта уже подтверждена");
  const emailSent = await sendVerify(userId, target, origin);
  return statusOf(user, { emailSent, unchanged: false });
}

export async function confirmEmail(rawToken: string) {
  const token = readPresentedToken(rawToken);
  if (!token) return false;
  const tokenHash = hashAuthToken(token);
  return db.transaction(async (tx) => {
    const [tok] = await tx
      .update(authTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(authTokens.tokenHash, tokenHash),
          eq(authTokens.kind, "verify"),
          isNull(authTokens.usedAt),
          sql`${authTokens.expiresAt} > now()`,
        ),
      )
      .returning();
    if (!tok) return false;
    const [user] = await tx.select().from(users).where(eq(users.id, tok.userId)).limit(1);
    if (!user) return false;

    if (user.pendingEmail === tok.email) {
      if (user.email && user.email !== tok.email) await releaseEmail(tx, user.email, user.id);
      await tx
        .update(users)
        .set({ email: tok.email, pendingEmail: null, emailVerifiedAt: new Date() })
        .where(eq(users.id, user.id));
      await tx
        .update(authTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(authTokens.userId, user.id), eq(authTokens.kind, "reset"), isNull(authTokens.usedAt)));
      return true;
    }

    if (user.email === tok.email) {
      if (user.pendingEmail && user.pendingEmail !== tok.email) await releaseEmail(tx, user.pendingEmail, user.id);
      await tx
        .update(users)
        .set({ emailVerifiedAt: new Date(), pendingEmail: null })
        .where(eq(users.id, user.id));
      return true;
    }
    return false;
  });
}

/** Письмо уходит только если эта почта — текущая почта аккаунта. Ответ вызывающему всегда одинаковый. */
export async function requestPasswordReset(rawEmail: string, origin: string) {
  const email = canonicalEmail(rawEmail);
  if (!email) return;
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!user || user.email !== email) return;
  const raw = await issueToken(user.id, "reset", email, RESET_TTL_MS);
  const url = `${origin}/auth/reset?token=${encodeURIComponent(raw)}`;
  await sendEmail(passwordResetEmail({ to: email, url }));
}

export async function resetPassword(rawToken: unknown, nextPassword: string) {
  const token = readPresentedToken(rawToken);
  if (!token) return null;
  const problem = passwordError(nextPassword);
  if (problem) throw new Error(problem);
  const passwordHash = await hashPassword(nextPassword);
  const tokenHash = hashAuthToken(token);
  return db.transaction(async (tx) => {
    const [tok] = await tx
      .update(authTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(authTokens.tokenHash, tokenHash),
          eq(authTokens.kind, "reset"),
          isNull(authTokens.usedAt),
          sql`${authTokens.expiresAt} > now()`,
        ),
      )
      .returning();
    if (!tok) return null;
    const [user] = await tx.select().from(users).where(eq(users.id, tok.userId)).limit(1);
    if (!user || user.email !== tok.email) return null;
    const [updated] = await tx
      .update(users)
      .set({
        passwordHash,
        tokenVersion: sql`${users.tokenVersion} + 1`,
        emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
      })
      .where(eq(users.id, user.id))
      .returning();
    await tx
      .update(authTokens)
      .set({ usedAt: new Date() })
      .where(and(eq(authTokens.userId, user.id), eq(authTokens.kind, "reset"), isNull(authTokens.usedAt)));
    return updated ?? null;
  });
}

export async function changePassword(userId: string, currentPassword: string, nextPassword: string) {
  const user = await findUserById(userId);
  if (!user) throw new Error("Аккаунт не найден");
  const problem = passwordError(nextPassword);
  if (problem) throw new Error(problem);
  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    throw new Error("Неверный текущий пароль");
  }
  if (currentPassword === nextPassword) throw new Error("Новый пароль совпадает с текущим");
  const passwordHash = await hashPassword(nextPassword);
  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(users)
      .set({
        passwordHash,
        tokenVersion: sql`${users.tokenVersion} + 1`,
      })
      .where(eq(users.id, userId))
      .returning();
    if (!updated) throw new Error("Аккаунт не найден");
    await tx
      .update(authTokens)
      .set({ usedAt: new Date() })
      .where(and(eq(authTokens.userId, userId), eq(authTokens.kind, "reset"), isNull(authTokens.usedAt)));
    return updated;
  });
}
