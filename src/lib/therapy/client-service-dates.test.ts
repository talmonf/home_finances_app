import assert from "node:assert/strict";
import test from "node:test";
import {
  clientCoversIsoDate,
  clientListedForConsultationDate,
  clientShownInConsultationList,
} from "@/lib/therapy/client-service-dates";

const start = new Date(Date.UTC(2024, 0, 10));
const end = new Date(Date.UTC(2026, 11, 31));

test("a consultation on the start or end date is inside the client's service", () => {
  assert.equal(clientCoversIsoDate(start, end, "2024-01-10"), true);
  assert.equal(clientCoversIsoDate(start, end, "2026-12-31"), true);
  assert.equal(clientCoversIsoDate(start, end, "2026-12-06"), true);
  assert.equal(clientCoversIsoDate(start, end, "2024-01-09"), false);
  assert.equal(clientCoversIsoDate(start, end, "2027-01-01"), false);
});

test("an open start or end date does not block the consultation", () => {
  assert.equal(clientCoversIsoDate(null, end, "2020-01-01"), true);
  assert.equal(clientCoversIsoDate(start, null, "2030-01-01"), true);
});

test("an inactive client appears only when the consultation is inside a dated span", () => {
  assert.equal(
    clientListedForConsultationDate(
      { isActive: false, startDate: start, endDate: end },
      "2026-12-06",
    ),
    true,
  );
  assert.equal(
    clientListedForConsultationDate(
      { isActive: false, startDate: start, endDate: null },
      "2026-12-06",
    ),
    false,
  );
  assert.equal(
    clientListedForConsultationDate(
      { isActive: true, startDate: start, endDate: end },
      "2027-02-01",
    ),
    false,
  );
});

test("the consultation dropdown omits inactive clients until a date is chosen", () => {
  const client = { isActive: false, startDate: start, endDate: end };
  assert.equal(clientShownInConsultationList(client, "2026-12-06", false), false);
  assert.equal(clientShownInConsultationList(client, "2026-12-06", true), true);
  assert.equal(clientShownInConsultationList(client, "2027-02-01", true), false);
  assert.equal(
    clientShownInConsultationList({ isActive: true, startDate: start, endDate: end }, "2026-12-06", false),
    true,
  );
  assert.equal(
    clientShownInConsultationList({ isActive: true, startDate: start, endDate: end }, "2027-02-01", false),
    false,
  );
});

test("a client with no service dates appears only while active", () => {
  assert.equal(
    clientListedForConsultationDate({ isActive: true, startDate: null, endDate: null }, "2026-12-06"),
    true,
  );
  assert.equal(
    clientListedForConsultationDate({ isActive: false, startDate: null, endDate: null }, "2026-12-06"),
    false,
  );
});
