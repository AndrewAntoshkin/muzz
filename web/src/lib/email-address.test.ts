import assert from "node:assert/strict";
import test from "node:test";
import { canonicalEmail, emailError, normalizeEmail } from "./email-address";

test("normalizeEmail trims and lowercases", () => {
  assert.equal(normalizeEmail("  Alice@Example.COM "), "alice@example.com");
});

test("canonicalEmail accepts a normal address", () => {
  assert.equal(canonicalEmail("a+tag@example.com"), "a+tag@example.com");
});

test("canonicalEmail rejects missing domain dot, spaces and junk", () => {
  assert.equal(canonicalEmail("user@localhost"), null);
  assert.equal(canonicalEmail("not an email"), null);
  assert.equal(canonicalEmail(""), null);
  assert.equal(canonicalEmail(42), null);
  assert.match(emailError("user@localhost") || "", /корректную/);
});
