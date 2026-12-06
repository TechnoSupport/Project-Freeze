import test from "node:test";
import assert from "node:assert/strict";
import { powerFault, type PowerReading } from "../hardware/power";

function reading(overrides: Partial<PowerReading> = {}): PowerReading {
  return { address: "0x44", voltageV: 12, currentA: 1, powerW: 12, ok: true, ...overrides };
}

test("healthy power reading has no fault", () => {
  assert.equal(powerFault([reading()]), null);
});

test("missing sensor is a fault", () => {
  assert.equal(powerFault([]), "INA260 unavailable");
});

test("over-current and under-voltage are detected", () => {
  assert.match(powerFault([reading({ currentA: 9 })]) || "", /over-current/);
  assert.match(powerFault([reading({ voltageV: 0.5 })]) || "", /under-voltage/);
});
