import assert from "node:assert/strict";
import test from "node:test";
import { publicAppUrl } from "./app-url";

test("APP_URL wins and must be an origin", () => {
  assert.equal(publicAppUrl(undefined, { APP_URL: "https://kadr.example" }), "https://kadr.example");
  assert.throws(() => publicAppUrl(undefined, { APP_URL: "https://kadr.example/app" }), /path/);
  assert.throws(() => publicAppUrl(undefined, { APP_URL: "javascript:alert(1)" }));
});

test("production does not trust the request host", () => {
  const req = new Request("http://evil.example/auth/forgot", { headers: { host: "evil.example" } });
  assert.throws(() => publicAppUrl(req, { NODE_ENV: "production" }), /APP_URL/);
  assert.equal(
    publicAppUrl(req, { NODE_ENV: "production", VERCEL_URL: "kadr.vercel.app" }),
    "https://kadr.vercel.app",
  );
});

test("development uses the local host", () => {
  const req = new Request("http://localhost:3000/auth/forgot", { headers: { host: "localhost:3000" } });
  assert.equal(publicAppUrl(req, { NODE_ENV: "development" }), "http://localhost:3000");
});
