import { ConsoleEmailProvider } from "./console-provider";
import { ResendEmailProvider } from "./resend-provider";
import type { EmailMessage, EmailProvider } from "./types";

export type { EmailMessage, EmailProvider };

/**
 * Resend, если задан `RESEND_API_KEY`. Иначе письмо пишется в лог процесса —
 * так локально можно открыть ссылку из консоли, не заводя почтовый ящик.
 */
export function createEmailProvider(env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): EmailProvider {
  const key = env.RESEND_API_KEY?.trim();
  if (key) {
    const from = env.EMAIL_FROM?.trim();
    if (!from) throw new Error("EMAIL_FROM is required when RESEND_API_KEY is set");
    return new ResendEmailProvider(key, from, fetchImpl);
  }
  if (env.NODE_ENV === "production") {
    console.warn("[kadr:email] RESEND_API_KEY is empty — messages are only logged, not delivered");
  }
  return new ConsoleEmailProvider();
}

export async function sendEmail(message: EmailMessage) {
  await createEmailProvider().send(message);
}
