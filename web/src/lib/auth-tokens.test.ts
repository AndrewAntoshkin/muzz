import assert from "node:assert/strict";
import test from "node:test";
import { hashAuthToken, newAuthToken, readPresentedToken } from "./auth-tokens";

test("newAuthToken is url-safe and hashes to sha256 hex", () => {
  const token = newAuthToken();
  assert.match(token, /^[A-Za-z0-9_-]+$/);
  assert.ok(token.length >= 20);
  const hash = hashAuthToken(token);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.notEqual(hash, token);
  assert.equal(hashAuthToken(token), hash);
});

test("readPresentedToken drops empty and hostile values", () => {
  assert.equal(readPresentedToken(""), null);
  assert.equal(readPresentedToken("short"), null);
  assert.equal(readPresentedToken("javascript:alert(1)"), null);
  assert.equal(readPresentedToken(`${"a".repeat(20)}`), "a".repeat(20));
});
