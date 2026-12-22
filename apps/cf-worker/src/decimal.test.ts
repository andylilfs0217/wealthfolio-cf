import assert from "node:assert/strict";
import { test } from "node:test";
import { roundDp } from "./decimal.ts";

test("roundDp rounds half to even like rust_decimal", () => {
  assert.equal(roundDp("4.85599994659423828125", 8), "4.85599995");
  assert.equal(roundDp("2.5", 0), "2");
  assert.equal(roundDp("3.5", 0), "4");
  assert.equal(roundDp("-2.5", 0), "-2");
  assert.equal(roundDp("1.005", 2), "1.00");
  assert.equal(roundDp("1.015", 2), "1.02");
  assert.equal(roundDp("1.0051", 2), "1.01");
  assert.equal(roundDp("0.999999999", 8), "1.00000000");
  assert.equal(roundDp("-0.000000001", 8), "0.00000000");
  assert.equal(roundDp("12.5", 8), "12.5");
  assert.equal(roundDp("7", 2), "7");
  assert.equal(roundDp("-0.5", 0), "0"); // checked against rust_decimal 1.x
});
