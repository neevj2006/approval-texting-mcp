import assert from "node:assert/strict";
import test from "node:test";
import { inQuietHours } from "../src/policy.ts";

test("quiet hours start at 20:00 and end at 08:00 local time", () => {
  const zone = "America/New_York";
  assert.equal(inQuietHours(Date.parse("2026-07-01T23:59:59Z"), zone), false);
  assert.equal(inQuietHours(Date.parse("2026-07-02T00:00:00Z"), zone), true);
  assert.equal(inQuietHours(Date.parse("2026-07-02T11:59:59Z"), zone), true);
  assert.equal(inQuietHours(Date.parse("2026-07-02T12:00:00Z"), zone), false);
});

test("quiet hours follow each contact's IANA time zone and daylight saving", () => {
  const winterEvening = Date.parse("2026-01-15T01:00:00Z");
  assert.equal(inQuietHours(winterEvening, "America/New_York"), true);
  assert.equal(inQuietHours(winterEvening, "America/Los_Angeles"), false);
  assert.equal(inQuietHours(Date.parse("2026-01-15T12:30:00Z"), "America/New_York"), true);
  assert.equal(inQuietHours(Date.parse("2026-07-15T12:30:00Z"), "America/New_York"), false);
});
