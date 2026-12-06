import express from "express";
import fs from "fs";
import path from "path";
import { setPumpSpeed, getPumpSpeed, stopPump, getPumpMode } from "./hardware/pump";
import { readTemperature } from "./hardware/temperature";
import { calculatePumpOutput, TARGET_TEMPERATURE } from "./hardware/pumpController";
import { readPower, powerFault, getPowerMode, type PowerReading } from "./hardware/power";
import { scanRfid, getRfidTransport } from "./hardware/rfid";
import { getInventory, getLastId, addFood, removeFood } from "./data/inventory";
import { assignTag, getTags, processTagScan, removeTag, getRfidEventsFile, type RfidEvent } from "./data/rfidInventory";
import { recordTelemetry, recentTelemetry, startTestSession, stopTestSession, getTestState, getTelemetryFile, type TelemetrySample } from "./data/telemetry";
import { shutdownPi, rebootPi } from "./hardware/system";

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const telemetryIntervalMs = Math.max(1000, Number(process.env.TELEMETRY_INTERVAL_MS || 5000));
const autoControl = process.env.AUTO_CONTROL_ENABLED === "true";
const hardwareAutoAllowed = getPumpMode() !== "hardware" || process.env.ALLOW_HARDWARE_AUTO_CONTROL === "true";

let shuttingDown = false;
let cycleRunning = false;
let latestSample: TelemetrySample | null = null;
let lastFault: string | null = null;
let lastRfidError: string | null = null;
let lastScannedUid: string | null = null;
let lastRfidEvent: RfidEvent | null = null;
let rfidFirmware: string | null = null;
let tagStillPresent: string | null = null;

app.use(express.json());
app.use(express.static(path.join(process.cwd(), "public")));

function errorText(error: unknown): string { return error instanceof Error ? error.message : String(error); }

function combinedInventory() {
  const manual = getInventory().map(item => ({ ...item, source: "manual" }));
  const tagged = getTags().filter(tag => tag.present).map((tag, index) => ({
    id: 1_000_000 + index, name: tag.name, quantity: tag.quantity, source: "rfid", uid: tag.uid
  }));
  return [...manual, ...tagged];
}

async function safeStop(reason: string): Promise<void> {
  lastFault = reason;
  console.error(`SAFE STOP: ${reason}`);
  try { await stopPump(); } catch (error) { console.error("Emergency pump stop failed:", error); }
}

async function runCycle(): Promise<void> {
  if (cycleRunning || shuttingDown) return;
  cycleRunning = true;
  const timestamp = new Date().toISOString();
  let temperatureC: number | null = null;
  let pumpCommandPercent: number | null = null;
  let powerSensors: PowerReading[] = [];
  let fault: string | null = null;
  try {
    const [temperatureResult, pumpResult, powerResult] = await Promise.allSettled([readTemperature(), getPumpSpeed(), readPower()]);
    if (temperatureResult.status === "fulfilled") temperatureC = temperatureResult.value;
    else fault = `Temperature sensor: ${errorText(temperatureResult.reason)}`;
    if (pumpResult.status === "fulfilled") pumpCommandPercent = pumpResult.value;
    else fault = fault || `Pump controller: ${errorText(pumpResult.reason)}`;
    if (powerResult.status === "fulfilled") {
      powerSensors = powerResult.value;
      const detected = powerFault(powerSensors);
      if (detected) fault = fault || detected;
    } else fault = fault || `Power sensor: ${errorText(powerResult.reason)}`;

    const powerRequired = process.env.POWER_REQUIRED_FOR_PUMP !== "false" && getPowerMode() !== "disabled";
    if (temperatureC === null || pumpCommandPercent === null || (powerRequired && !!fault)) {
      await safeStop(fault || "Required hardware unavailable");
      pumpCommandPercent = 0;
    } else if (autoControl && hardwareAutoAllowed) {
      const next = calculatePumpOutput(temperatureC, pumpCommandPercent);
      if (next !== pumpCommandPercent) pumpCommandPercent = await setPumpSpeed(next);
      lastFault = null;
    } else if (!fault) lastFault = null;
  } catch (error) {
    fault = `Control cycle: ${errorText(error)}`;
    await safeStop(fault);
    pumpCommandPercent = 0;
  } finally {
    const powers = powerSensors.map(reading => reading.powerW).filter((value): value is number => value !== null);
    latestSample = recordTelemetry({
      timestamp, temperatureC, targetTemperatureC: TARGET_TEMPERATURE, pumpCommandPercent, powerSensors,
      totalPowerW: powers.length ? powers.reduce((sum, value) => sum + value, 0) : null,
      fault: fault || lastFault
    });
    cycleRunning = false;
  }
}

async function pollRfid(): Promise<void> {
  if (shuttingDown || getRfidTransport() === "disabled") return;
  try {
    const scan = await scanRfid(0.4);
    rfidFirmware = scan.firmware;
    lastRfidError = null;
    if (!scan.uid) tagStillPresent = null;
    else {
      lastScannedUid = scan.uid;
      if (tagStillPresent !== scan.uid) {
        tagStillPresent = scan.uid;
        lastRfidEvent = processTagScan(scan.uid);
      }
    }
  } catch (error) { lastRfidError = errorText(error); }
  finally {
    if (!shuttingDown) setTimeout(() => void pollRfid(), Math.max(250, Number(process.env.RFID_POLL_MS || 500)));
  }
}

async function shutdownController(exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  await safeStop("Controller shutting down");
  process.exit(exitCode);
}
process.once("SIGINT", () => void shutdownController());
process.once("SIGTERM", () => void shutdownController());
process.once("uncaughtException", error => { console.error(error); void shutdownController(1); });
process.once("unhandledRejection", error => { console.error(error); void shutdownController(1); });

app.get("/api/health", (_req, res) => res.json({
  status: lastFault ? "fault" : "ok", fault: lastFault, pumpMode: getPumpMode(), powerMode: getPowerMode(),
  rfidTransport: getRfidTransport(), automaticControl: autoControl && hardwareAutoAllowed
}));

app.get("/api/status", (_req, res) => res.json({
  temperature: latestSample?.temperatureC ?? null,
  targetTemperature: TARGET_TEMPERATURE,
  pumpPower: latestSample?.pumpCommandPercent ?? null,
  pumpCommandPercent: latestSample?.pumpCommandPercent ?? null,
  measuredRpm: null,
  pumpMode: getPumpMode(), automaticControl: autoControl && hardwareAutoAllowed,
  power: latestSample?.powerSensors ?? [], totalPowerW: latestSample?.totalPowerW ?? null,
  energyWh: latestSample?.energyWh ?? getTestState().energyWh,
  inventory: combinedInventory(), lastRfidEvent, test: getTestState(),
  hardware: {
    temperature: latestSample && latestSample.temperatureC !== null ? "ok" : "error",
    pump: latestSample && latestSample.pumpCommandPercent !== null ? "ok" : "error",
    power: latestSample?.powerSensors.every(sensor => sensor.ok) && latestSample?.powerSensors.length ? "ok" : (getPowerMode() === "disabled" ? "disabled" : "error"),
    rfid: getRfidTransport() === "disabled" ? "disabled" : (lastRfidError ? "error" : "ok")
  }
}));

app.get("/api/inventory", (_req, res) => res.json({ inventory: combinedInventory(), tags: getTags() }));
app.post("/api/inventory", (req, res) => {
  const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
  const quantity = Number(req.body.quantity);
  if (!name || !Number.isInteger(quantity) || quantity < 1) return void res.status(400).json({ error: "Name and a positive whole-number quantity are required" });
  const item = { id: getLastId() + 1, name, quantity };
  addFood(item);
  res.status(201).json(item);
});
app.delete("/api/inventory/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return void res.status(400).json({ error: "Invalid item ID" });
  removeFood(id);
  res.status(204).send();
});

app.get("/api/rfid/status", (_req, res) => res.json({
  transport: getRfidTransport(), firmware: rfidFirmware, lastScannedUid, lastEvent: lastRfidEvent,
  error: lastRfidError, tags: getTags()
}));
app.post("/api/rfid/assign", (req, res) => {
  try {
    const uid = typeof req.body.uid === "string" && req.body.uid ? req.body.uid : lastScannedUid;
    if (!uid) return void res.status(400).json({ error: "Scan a tag first or enter its UID" });
    res.status(201).json(assignTag(uid, String(req.body.name || ""), Number(req.body.quantity)));
  } catch (error) { res.status(400).json({ error: errorText(error) }); }
});
app.delete("/api/rfid/tags/:uid", (req, res) => {
  if (!removeTag(req.params.uid)) return void res.status(404).json({ error: "Tag not found" });
  res.status(204).send();
});
app.get("/api/rfid/events/export", (_req, res) => {
  const file = getRfidEventsFile();
  if (!fs.existsSync(file)) return void res.status(404).json({ error: "No RFID events recorded yet" });
  res.download(file, "project-freeze-rfid-events.csv");
});

app.get("/api/telemetry/recent", (req, res) => res.json({ samples: recentTelemetry(Number(req.query.limit) || 240) }));
app.get("/api/telemetry/export", (req, res) => {
  const session = typeof req.query.session === "string" ? req.query.session : null;
  const file = getTelemetryFile(session);
  if (!fs.existsSync(file)) return void res.status(404).json({ error: "No telemetry recorded yet" });
  res.download(file, session ? `project-freeze-${path.basename(session)}.csv` : "project-freeze-telemetry.csv");
});
app.post("/api/test/start", (_req, res) => res.json({ sessionId: startTestSession() }));
app.post("/api/test/stop", (_req, res) => res.json({ sessionId: stopTestSession() }));
app.get("/api/test/status", (_req, res) => res.json(getTestState()));

app.get("/api/temperature", (_req, res) => res.json({ temperature: latestSample?.temperatureC ?? null }));
app.post("/api/pump/speed", async (req, res) => {
  try {
    const speed = req.body.speed;
    if (typeof speed !== "number" || !Number.isFinite(speed) || speed < 0 || speed > 100) return void res.status(400).json({ error: "Speed must be between 0 and 100" });
    if (speed > 0 && lastFault) return void res.status(409).json({ error: `Pump is locked off: ${lastFault}` });
    res.json({ speed: await setPumpSpeed(speed) });
  } catch (error) { res.status(500).json({ error: `Failed to set pump speed: ${errorText(error)}` }); }
});
app.get("/api/pump/speed", async (_req, res) => {
  try { res.json({ speed: await getPumpSpeed(), measuredRpm: null }); }
  catch (error) { res.status(500).json({ error: `Failed to get pump speed: ${errorText(error)}` }); }
});
app.post("/api/pump/stop", async (_req, res) => {
  try { await stopPump(); res.json({ speed: 0, message: "Pump stopped" }); }
  catch (error) { res.status(500).json({ error: `Failed to stop pump: ${errorText(error)}` }); }
});

function requireLocalRequest(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const address = req.socket.remoteAddress || "";
  if (["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address)) return next();
  res.status(403).json({ error: "Power controls are available only on the Pi display" });
}
app.post("/api/system/shutdown", requireLocalRequest, (_req, res) => { res.json({ message: "Shutting down..." }); setTimeout(shutdownPi, 1000); });
app.post("/api/system/reboot", requireLocalRequest, (_req, res) => { res.json({ message: "Rebooting..." }); setTimeout(rebootPi, 1000); });

async function main(): Promise<void> {
  console.log("Project Freeze starting; stopping pump before hardware checks.");
  try { await stopPump(); } catch (error) { console.error("Startup safe-stop failed:", error); }
  await runCycle();
  setInterval(() => void runCycle(), telemetryIntervalMs);
  void pollRfid();
  app.listen(PORT, HOST, () => console.log(`Project Freeze UI running at http://${HOST}:${PORT}`));
}

void main();
