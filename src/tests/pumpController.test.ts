import test from "node:test";
import assert from "node:assert/strict";
import { calculatePumpOutput, TARGET_TEMPERATURE } from "../hardware/pumpController";

test("target defaults to freezer target", () => {
  assert.equal(TARGET_TEMPERATURE, -20);
});

test("invalid temperature commands a safe stop", () => {
  assert.equal(calculatePumpOutput(Number.NaN, 60), 0);
});

test("output changes are rate limited", () => {
  assert.equal(calculatePumpOutput(-10, 40), 45);
});

test("pump stops at the low-temperature cutoff", () => {
  assert.equal(calculatePumpOutput(-21, 50), 0);
});
