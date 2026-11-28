import type { EmailMessage } from "./types";

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function layout(opts: { title: string; paragraphs: string[]; actionLabel: string; url: string; note: string }) {
  const url = escapeHtml(opts.url);
  const paragraphs = opts.paragraphs
    .map((p) => `<p style="margin:0 0 12px;font-size:16px;line-height:1.5;">${escapeHtml(p)}</p>`)
    .join("");
  const html = `<!DOCTYPE html>
<html lang="ru">
<body style="margin:0;padding:0;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#121212;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:16px;padding:32px 28px;">
        <tr><td style="font-size:20px;font-weight:700;letter-spacing:0.08em;">кадр</td></tr>
        <tr><td style="padding-top:18px;">${paragraphs}</td></tr>
        <tr><td style="padding-top:8px;">
          <a href="${url}" style="display:inline-block;background:#121212;color:#ffffff;text-decoration:none;border-radius:999px;padding:12px 22px;font-size:14px;">${escapeHtml(opts.actionLabel)}</a>
        </td></tr>
        <tr><td style="padding-top:18px;font-size:13px;line-height:1.5;color:#5c5c5c;">
          ${escapeHtml(opts.note)}<br>Если кнопка не открывается, скопируйте ссылку:<br>
          <a href="${url}" style="color:#121212;">${url}</a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  const text = [opts.title, "", ...opts.paragraphs, "", `${opts.actionLabel}: ${opts.url}`, "", opts.note].join("\n");
  return { html, text };
}

export function verificationEmail(opts: { to: string; url: string; ttlLabel?: string }): EmailMessage {
  const ttl = opts.ttlLabel ?? "48 часов";
  const body = layout({
    title: "Подтвердите почту в Кадре",
    paragraphs: [
      "Здравствуйте!",
      "Подтвердите почту в «Кадре», чтобы она считалась вашей и с неё можно было восстановить пароль.",
    ],
    actionLabel: "Подтвердить почту",
    url: opts.url,
    note: `Ссылка действует ${ttl} и сработает один раз. Если вы не регистрировались и не меняли почту, ничего делать не нужно.`,
  });
  return { to: opts.to, subject: "Подтвердите почту в Кадре", ...body };
}

export function passwordResetEmail(opts: { to: string; url: string; ttlLabel?: string }): EmailMessage {
  const ttl = opts.ttlLabel ?? "30 минут";
  const body = layout({
    title: "Сброс пароля в Кадре",
    paragraphs: [
      "Здравствуйте!",
      "Кто-то запросил сброс пароля в «Кадре». Если это вы, задайте новый пароль по ссылке.",
    ],
    actionLabel: "Задать новый пароль",
    url: opts.url,
    note: `Ссылка действует ${ttl} и сработает один раз. Если вы не запрашивали сброс, проигнорируйте письмо — пароль не изменится.`,
  });
  return { to: opts.to, subject: "Сброс пароля в Кадре", ...body };
}
