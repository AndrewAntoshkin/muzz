import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { emailClaims } from "@/db/schema";

export class EmailTakenError extends Error {
  constructor() {
    super("Эта почта уже используется");
    this.name = "EmailTakenError";
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Занять адрес за пользователем. Повтор своего адреса — не ошибка. */
export async function claimEmail(tx: Tx, email: string, userId: string) {
  const inserted = await tx.insert(emailClaims).values({ email, userId }).onConflictDoNothing().returning();
  if (inserted.length) return;
  const [existing] = await tx.select().from(emailClaims).where(eq(emailClaims.email, email)).limit(1);
  if (existing?.userId === userId) return;
  throw new EmailTakenError();
}

export async function releaseEmail(tx: Tx, email: string, userId: string) {
  await tx.delete(emailClaims).where(and(eq(emailClaims.email, email), eq(emailClaims.userId, userId)));
}
