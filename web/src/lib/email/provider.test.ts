import assert from "node:assert/strict";
import test from "node:test";
import { createEmailProvider } from "./index";

test("missing key uses the console provider", () => {
  const provider = createEmailProvider({ NODE_ENV: "development" });
  assert.equal(provider.name, "console");
});

test("Resend requires EMAIL_FROM and posts the letter", async () => {
  assert.throws(() => createEmailProvider({ RESEND_API_KEY: "re_test", NODE_ENV: "test" }), /EMAIL_FROM/);

  let captured: { url: string; auth: string; body: unknown } | null = null;
  const fetchImpl: typeof fetch = async (input, init) => {
    captured = {
      url: String(input),
      auth: new Headers(init?.headers).get("authorization") || "",
      body: JSON.parse(String(init?.body)),
    };
    return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
  };
  const provider = createEmailProvider(
    { RESEND_API_KEY: "re_test", EMAIL_FROM: "Кадр <noreply@kadr.example>", NODE_ENV: "test" },
    fetchImpl,
  );
  assert.equal(provider.name, "resend");
  await provider.send({ to: "a@b.c", subject: "Тема", text: "текст", html: "<p>текст</p>" });
  assert.ok(captured);
  const sent = captured as { url: string; auth: string; body: { from: string; to: string[]; subject: string } };
  assert.equal(sent.url, "https://api.resend.com/emails");
  assert.equal(sent.auth, "Bearer re_test");
  assert.equal(sent.body.from, "Кадр <noreply@kadr.example>");
  assert.deepEqual(sent.body.to, ["a@b.c"]);
  assert.equal(sent.body.subject, "Тема");
  assert.equal(JSON.stringify(sent.body).includes("re_test"), false);
});
