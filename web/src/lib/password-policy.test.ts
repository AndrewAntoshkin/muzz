import assert from "node:assert/strict";
import test from "node:test";
import { passwordError } from "./password-policy";

test("passwordError requires 8 to 200 characters", () => {
  assert.match(passwordError("short") || "", /8/);
  assert.equal(passwordError("longenough"), null);
  assert.match(passwordError("x".repeat(201)) || "", /длинн/);
  assert.match(passwordError("") || "", /Укажите/);
});
