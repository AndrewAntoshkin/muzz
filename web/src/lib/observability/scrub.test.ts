import assert from "node:assert/strict";
import test from "node:test";
import { serializeError } from "./log";
import { FILTERED, scrub, scrubEvent, scrubString } from "./scrub";

test("Drizzle query params are removed from error text and stack", () => {
  const message = "Failed query: select * from users where login = $1\nparams: someone@example.com,hunter2";
  assert.equal(scrubString(message), `Failed query: select * from users where login = $1\nparams: ${FILTERED}`);
  const stack = `Error: ${message}\n    at queryWithCache (drizzle.js:1:1)`;
  assert.equal(
    scrubString(stack),
    `Error: Failed query: select * from users where login = $1\nparams: ${FILTERED}\n    at queryWithCache (drizzle.js:1:1)`,
  );
});

test("tokens, credentials and emails are masked in free text", () => {
  assert.equal(scrubString("Authorization: Bearer abcdefghijklmnop123"), `Authorization: Bearer ${FILTERED}`);
  assert.equal(scrubString("cookie eyJhbGciOiJIUzI1NiJ9.eyJpZCI6InVzciJ9.c2lnbmF0dXJl"), `cookie ${FILTERED}`);
  assert.equal(scrubString("postgres://kadr:secret@db.example.com/kadr"), `postgres://${FILTERED}@db.example.com/kadr`);
  assert.equal(scrubString("/api/x?token=abc&email=a%40b.co&page=2"), `/api/x?token=${FILTERED}&email=${FILTERED}&page=2`);
  assert.equal(scrubString("retry failed: api_key=AKIA123 token=abc region=eu"), `retry failed: api_key=${FILTERED} token=${FILTERED} region=eu`);
  assert.equal(scrubString('{"login":"x","password":"hunter2"}'), `{"login":"x","password":"${FILTERED}"}`);
  assert.equal(scrubString("письмо для anna.k@example.ru не ушло"), "письмо для [email] не ушло");
});

test("ordinary messages stay readable", () => {
  for (const text of ["Неверный логин или пароль", "status code=500", "GET /api/people?page=2&q=актёр"]) {
    assert.equal(scrubString(text), text);
  }
});

test("sensitive keys are filtered at any depth, harmless values are kept", () => {
  const input = {
    user: { id: "usr_1", email: "a@b.co" },
    headers: { cookie: "kadr_session=x", "user-agent": "ua" },
    list: [{ password: "p", note: "see a@b.co" }],
    hasPassword: true,
    passwordHint: "",
  };
  assert.deepEqual(scrub(input), {
    user: { id: "usr_1", email: FILTERED },
    headers: { cookie: FILTERED, "user-agent": "ua" },
    list: [{ password: FILTERED, note: "see [email]" }],
    hasPassword: true,
    passwordHint: "",
  });
  assert.equal(input.user.email, "a@b.co");
});

test("scrubEvent leaves SDK metadata untouched", () => {
  const metadata = { normalizedRequest: { headers: { cookie: "kadr_session=x" } } };
  const event = scrubEvent({ message: "token=abc", extra: { secret: "s" }, sdkProcessingMetadata: metadata });
  assert.equal(event.message, `token=${FILTERED}`);
  assert.deepEqual(event.extra, { secret: FILTERED });
  assert.equal(event.sdkProcessingMetadata, metadata);
});

test("serializeError keeps the cause chain and scrubs it", () => {
  const cause = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
  const err = new Error("Failed query: select 1\nparams: secret-value", { cause });
  const out = serializeError(err) as { message: string; stack: string; cause: { message: string; code: string } };
  assert.equal(out.message, `Failed query: select 1\nparams: ${FILTERED}`);
  assert.doesNotMatch(out.stack, /secret-value/);
  assert.equal(out.cause.code, "ECONNREFUSED");
  assert.equal(out.cause.message, "connect ECONNREFUSED");
});
