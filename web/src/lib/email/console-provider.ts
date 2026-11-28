import type { EmailMessage, EmailProvider } from "./types";

/** Локальная заглушка: письма не уходят наружу, ссылка видна в логе сервера. */
export class ConsoleEmailProvider implements EmailProvider {
  readonly name = "console";

  async send(message: EmailMessage) {
    const link = message.text.match(/https?:\/\/\S+/)?.[0];
    console.info(
      [
        "[kadr:email] provider=console",
        `[kadr:email] to=${message.to}`,
        `[kadr:email] subject=${message.subject}`,
        link ? `[kadr:email] link: ${link}` : "[kadr:email] link: (none)",
        "[kadr:email] text:",
        message.text,
        "[kadr:email] end",
      ].join("\n"),
    );
  }
}
