import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const htmlPath = path.resolve("home_expense.htm");
const html = fs.readFileSync(htmlPath, "utf8");

function extractFn(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Function ${name} not found in home_expense.htm`);
  let depth = 0;
  let inBrace = false;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (ch === "{") {
      depth++;
      inBrace = true;
    } else if (ch === "}") {
      depth--;
      if (inBrace && depth === 0) {
        return source.slice(start, i + 1);
      }
    }
  }
  throw new Error(`Could not parse function ${name}`);
}

const ctx = {};
vm.runInNewContext(
  [
    extractFn(html, "otaAddDays"),
    extractFn(html, "otaMonthDays"),
    extractFn(html, "otaIsActiveOccupancy"),
    extractFn(html, "otaBookingTypeLabel"),
    extractFn(html, "otaPartitionClashes"),
    extractFn(html, "otaCalcDerivedPrice"),
    extractFn(html, "otaNormalizeChannel"),
  ].join("\n\n"),
  ctx
);

test("otaCalcDerivedPrice matches HostPlatform & Postgres rounding", () => {
  assert.equal(
    ctx.otaCalcDerivedPrice(320, { calc_type: "percentage", calc_is_positive: true, calc_amount: 0.34, rounding_mode: "round" }),
    429
  );
  assert.equal(
    ctx.otaCalcDerivedPrice(320, { calc_type: "percentage", calc_is_positive: true, calc_amount: 0.43, rounding_mode: "round" }),
    458
  );
  assert.equal(
    ctx.otaCalcDerivedPrice(320, { calc_type: "percentage", calc_is_positive: true, calc_amount: 0.18, rounding_mode: "round" }),
    378
  );
  assert.equal(
    ctx.otaCalcDerivedPrice(300, { calc_type: "amount", calc_is_positive: false, calc_amount: 50, rounding_mode: "round" }),
    250
  );
  assert.equal(
    ctx.otaCalcDerivedPrice(20, { calc_type: "amount", calc_is_positive: false, calc_amount: 50, rounding_mode: "round" }),
    0
  );
});

test("otaIsActiveOccupancy matches live Supabase reservation statuses", () => {
  assert.equal(ctx.otaIsActiveOccupancy({ booking_type: 3, booking_status: "Confirmed" }), true);
  assert.equal(ctx.otaIsActiveOccupancy({ booking_type: 3, booking_status: "Reserved" }), true);
  assert.equal(ctx.otaIsActiveOccupancy({ booking_type: 3, booking_status: "Awaiting Payment" }), true);
  assert.equal(ctx.otaIsActiveOccupancy({ booking_type: 3, booking_status: "checkin" }), true);
  assert.equal(ctx.otaIsActiveOccupancy({ booking_type: 3, booking_status: "Cancelled by OTA" }), false);
  assert.equal(ctx.otaIsActiveOccupancy({ booking_type: 3, booking_status: "Cancelled by Guest" }), false);
  assert.equal(ctx.otaIsActiveOccupancy({ booking_type: 3, booking_status: "No Show" }), false);
  assert.equal(ctx.otaIsActiveOccupancy({ booking_type: 3, booking_status: "vacantClean" }), false);
  // Live HostPlatform blocks/maintenance have empty string booking_status
  assert.equal(ctx.otaIsActiveOccupancy({ booking_type: 6, booking_status: "" }), true);
  assert.equal(ctx.otaIsActiveOccupancy({ booking_type: 5, booking_status: "" }), true);
  assert.equal(ctx.otaIsActiveOccupancy({ booking_type: 6, booking_status: "Cancelled by Host" }), false);
});

test("otaAddDays & otaMonthDays use UTC without timezone drift", () => {
  assert.equal(ctx.otaAddDays("2026-11-30", 1), "2026-12-01");
  assert.equal(ctx.otaAddDays("2027-09-15", 2), "2027-09-17");
  const nov = ctx.otaMonthDays("2026-11");
  assert.equal(nov.length, 30);
  assert.equal(nov[0].ymd, "2026-11-01");
  assert.equal(nov[29].ymd, "2026-11-30");
});

test("otaPartitionClashes separates active/future vs past clashes accurately", () => {
  const sample = [
    { reservation_a_code: "PAST1", a_end: "2024-08-22", b_end: "2024-08-19" },
    { reservation_a_code: "CUR1", a_end: "2026-11-24", b_end: "2026-11-26" },
    { reservation_a_code: "FUT1", a_end: "2027-01-05", b_end: "2027-01-03" },
  ];
  const res = ctx.otaPartitionClashes(sample, "2026-11-24");
  assert.equal(res.active.length, 2);
  assert.equal(res.past.length, 1);
  assert.equal(res.past[0].reservation_a_code, "PAST1");
  assert.equal(ctx.otaBookingTypeLabel(6), "Blocked");
  assert.equal(ctx.otaBookingTypeLabel(3), "OTA Platform");
});
