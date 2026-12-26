import assert from "node:assert/strict";
import test from "node:test";
import { accountEmailEquals, normalizeAccountEmail } from "@/lib/account-email";

test("normalizeAccountEmail trims and lowercases", () => {
  assert.equal(normalizeAccountEmail("  Mojaffe@gmail.com "), "mojaffe@gmail.com");
});

test("accountEmailEquals matches stored mixed-case emails", () => {
  assert.deepEqual(accountEmailEquals("mojaffe@gmail.com"), {
    equals: "mojaffe@gmail.com",
    mode: "insensitive",
  });
});
