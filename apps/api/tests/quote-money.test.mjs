import assert from "node:assert/strict";
import { test } from "node:test";
import { decimal, scaled, totals } from "../dist/sales-operations/money.js";

const line = (quantity, unitPrice, discountPercent = "0") => ({ quantity, unitPrice, discountPercent });
const one = (...values) => totals([line(...values)])?.lineTotals[0];

// TC-SOP-001 Unit: AC-SOP-003.
test("TC-SOP-001 line totals are exact and rounded half up to 2 decimals", () => {
  for (const [values, expected] of [
    [["40", "85.00"], "3400.00"],
    [["2000", "1.85", "5"], "3515.00"],
    [["1.5", "0.33"], "0.50"], // 0.495
    [["0.5", "0.01"], "0.01"], // 0.005 goes up
    [["0.499", "0.01"], "0.00"], // 0.00499 goes down
    [["1", "1.00", "0.5"], "1.00"], // 0.995 goes up
    [["3", "33.33", "33.33"], "66.66"], // 66.663333
    [["1", "0.10", "50"], "0.05"],
    [["1", "0.01", "50"], "0.01"],
    [["1", "0.01", "50.01"], "0.00"],
    [["0.001", "0.01"], "0.00"],
    [["7", "19.99", "100"], "0.00"],
    [["7", "0"], "0.00"],
    [["1", "9999999999999.99"], "9999999999999.99"],
  ]) assert.equal(one(...values), expected, values.join(" × "));
});

test("TC-SOP-001 the subtotal is the sum of the rounded lines", () => {
  assert.deepEqual(totals([line("0.5", "0.01"), line("0.5", "0.01"), line("0.5", "0.01")]), { lineTotals: ["0.01", "0.01", "0.01"], subtotal: "0.03" });
  assert.deepEqual(totals([]), { lineTotals: [], subtotal: "0.00" });
  // Binary floating point gives 0.30000000000000004 here.
  assert.equal(totals([line("1", "0.10"), line("1", "0.20")]).subtotal, "0.30");
  assert.equal(totals(Array.from({ length: 200 }, () => line("1", "0.10"))).subtotal, "20.00");
});

test("TC-SOP-001 a total that cannot be kept is refused", () => {
  assert.equal(totals([line("1", "9999999999999.99"), line("1", "0.01")]), null);
  assert.equal(totals([line("999999999.999", "9999999999999.99")]), null);
  assert.equal(totals([line("1", "9999999999999.99"), line("1", "0.00")]).subtotal, "9999999999999.99");
});

test("TC-SOP-001 decimal text survives the way there and back", () => {
  assert.equal(scaled("6.4", 2), 640n);
  assert.equal(scaled("0.001", 3), 1n);
  for (const text of ["0.00", "0.05", "12.30", "9999999999999.99"]) assert.equal(decimal(scaled(text, 2), 2), text);
  for (const wrong of ["1.234", "-1", "1e3", "", "a", "1,5"]) assert.throws(() => scaled(wrong, 2), undefined, wrong);
});
