import assert from "node:assert/strict";
import test from "node:test";
import {
  ageAtStartFromIsoDates,
  parseAgeAtStartYears,
  resolveAgeAtStartForSave,
} from "@/lib/therapy/client-age-at-start";

test("age uses the hospitalization start date, not a later calendar day", () => {
  assert.equal(ageAtStartFromIsoDates("1950-06-15", "2020-06-14"), 69);
  assert.equal(ageAtStartFromIsoDates("1950-06-15", "2020-06-15"), 70);
  assert.equal(ageAtStartFromIsoDates("1950-06-15", "2020-06-16"), 70);
});

test("age is blank when date of birth or start date is missing", () => {
  assert.equal(ageAtStartFromIsoDates("1950-06-15", ""), null);
  assert.equal(ageAtStartFromIsoDates("", "2020-06-15"), null);
  assert.equal(ageAtStartFromIsoDates(null, "2020-06-15"), null);
});

test("age is blank when the start date is before the date of birth", () => {
  assert.equal(ageAtStartFromIsoDates("2020-06-15", "2019-01-01"), null);
});

test("entered age is kept when date of birth is missing", () => {
  assert.equal(
    resolveAgeAtStartForSave({
      dateOfBirth: null,
      startDate: new Date(Date.UTC(2020, 5, 15)),
      enteredAge: 82,
    }),
    82,
  );
});

test("calculated age wins when date of birth and start date are both present", () => {
  assert.equal(
    resolveAgeAtStartForSave({
      dateOfBirth: new Date(Date.UTC(1950, 5, 15)),
      startDate: new Date(Date.UTC(2020, 5, 14)),
      enteredAge: 82,
    }),
    69,
  );
});

test("parseAgeAtStartYears accepts whole years and rejects invalid values", () => {
  assert.deepEqual(parseAgeAtStartYears(""), { ok: true, value: null });
  assert.deepEqual(parseAgeAtStartYears("82"), { ok: true, value: 82 });
  assert.deepEqual(parseAgeAtStartYears("0"), { ok: true, value: 0 });
  assert.equal(parseAgeAtStartYears("82.5").ok, false);
  assert.equal(parseAgeAtStartYears("-1").ok, false);
  assert.equal(parseAgeAtStartYears("131").ok, false);
});
