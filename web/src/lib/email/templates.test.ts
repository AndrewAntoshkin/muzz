import assert from "node:assert/strict";
import test from "node:test";
import { passwordResetEmail, verificationEmail } from "./templates";

const url = "https://kadr.example/auth/verify?token=abc&next=1";

test("verification letter is Russian and escapes the link", () => {
  const message = verificationEmail({ to: "a@b.c", url });
  assert.equal(message.subject, "Подтвердите почту в Кадре");
  assert.match(message.text, /Здравствуйте/);
  assert.ok(message.text.includes(url));
  assert.ok(message.html.includes("https://kadr.example/auth/verify?token=abc&amp;next=1"));
  assert.equal(message.html.includes("<script"), false);
});

test("reset letter names the one-time window", () => {
  const message = passwordResetEmail({ to: "a@b.c", url: "https://kadr.example/auth/reset?token=abc" });
  assert.match(message.subject, /Сброс пароля/);
  assert.match(message.text, /30 минут/);
  assert.match(message.text, /один раз/);
});
