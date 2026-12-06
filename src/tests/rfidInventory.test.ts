import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("assigned RFID tag toggles in and out and rejects a duplicate read", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "project-freeze-rfid-"));
  process.env.RFID_FILE = path.join(directory, "tags.json");
  process.env.RFID_EVENTS_FILE = path.join(directory, "events.csv");
  process.env.RFID_DEBOUNCE_MS = "3000";
  const inventory = await import("../data/rfidInventory.js");

  const tag = inventory.assignTag("04:aa-bb", "Test meal", 2);
  assert.equal(tag.uid, "04AABB");
  assert.equal(inventory.processTagScan(tag.uid, new Date("2026-01-01T00:00:00Z"))?.action, "in");
  assert.equal(inventory.processTagScan(tag.uid, new Date("2026-01-01T00:00:01Z")), null);
  assert.equal(inventory.processTagScan(tag.uid, new Date("2026-01-01T00:00:04Z"))?.action, "out");
  assert.match(fs.readFileSync(process.env.RFID_EVENTS_FILE, "utf8"), /Test meal,in,2/);

  fs.rmSync(directory, { recursive: true, force: true });
});
