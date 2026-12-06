import fs from "fs";
import path from "path";
import type { PowerReading } from "../hardware/power";

export type TelemetrySample = {
  timestamp: string;
  sessionId: string | null;
  temperatureC: number | null;
  targetTemperatureC: number;
  pumpCommandPercent: number | null;
  measuredRpm: null;
  powerSensors: PowerReading[];
  totalPowerW: number | null;
  energyWh: number;
  fault: string | null;
};

type TestState = { activeSessionId: string | null; lastSessionId: string | null; energyWh: number; lastSampleAt: string | null };

const telemetryFile = process.env.TELEMETRY_FILE || path.resolve(process.cwd(), "data/telemetry.csv");
const stateFile = process.env.TEST_STATE_FILE || path.resolve(process.cwd(), "data/test-state.json");
const sessionsDir = process.env.TEST_SESSIONS_DIR || path.resolve(process.cwd(), "data/test-sessions");
const header = "timestamp,session_id,temperature_c,target_temperature_c,pump_command_percent,measured_rpm,sensor_address,voltage_v,current_a,power_w,total_power_w,energy_wh,fault\n";

function loadState(): TestState {
  try {
    const value = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    return { activeSessionId: value.activeSessionId ?? null, lastSessionId: value.lastSessionId ?? null, energyWh: Number(value.energyWh) || 0, lastSampleAt: value.lastSampleAt ?? null };
  } catch {
    return { activeSessionId: null, lastSessionId: null, energyWh: 0, lastSampleAt: null };
  }
}

let state = loadState();

function saveState(): void {
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  const temporary = `${stateFile}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(state, null, 2));
  fs.renameSync(temporary, stateFile);
}

function csv(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function append(file: string, rows: string[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.appendFileSync(file, header);
  fs.appendFileSync(file, rows.join(""));
}

export function recordTelemetry(input: Omit<TelemetrySample, "sessionId" | "energyWh" | "measuredRpm">): TelemetrySample {
  const totalPowerW = input.totalPowerW;
  const sampleTime = new Date(input.timestamp).getTime();
  if (totalPowerW !== null && state.lastSampleAt) {
    const hours = Math.max(0, Math.min(60_000, sampleTime - new Date(state.lastSampleAt).getTime())) / 3_600_000;
    state.energyWh += totalPowerW * hours;
  }
  state.lastSampleAt = input.timestamp;
  const sample: TelemetrySample = { ...input, sessionId: state.activeSessionId, measuredRpm: null, energyWh: state.energyWh };
  const sensors = sample.powerSensors.length ? sample.powerSensors : [{ address: "", voltageV: null, currentA: null, powerW: null, ok: false }];
  const rows = sensors.map(sensor => [
    sample.timestamp, sample.sessionId, sample.temperatureC, sample.targetTemperatureC,
    sample.pumpCommandPercent, "", sensor.address, sensor.voltageV, sensor.currentA,
    sensor.powerW, sample.totalPowerW, sample.energyWh, sample.fault
  ].map(csv).join(",") + "\n");
  append(telemetryFile, rows);
  if (sample.sessionId) append(path.join(sessionsDir, `${sample.sessionId}.csv`), rows);
  saveState();
  return sample;
}

export function startTestSession(): string {
  if (state.activeSessionId) return state.activeSessionId;
  const id = new Date().toISOString().replace(/[:.]/g, "-");
  state = { activeSessionId: id, lastSessionId: id, energyWh: 0, lastSampleAt: null };
  saveState();
  return id;
}

export function stopTestSession(): string | null {
  const id = state.activeSessionId;
  state.activeSessionId = null;
  saveState();
  return id;
}

export function getTestState(): TestState {
  return { ...state };
}

export function getTelemetryFile(sessionId?: string | null): string {
  if (sessionId) return path.join(sessionsDir, `${path.basename(sessionId)}.csv`);
  return telemetryFile;
}

export function recentTelemetry(limit = 240): Record<string, string>[] {
  try {
    const lines = fs.readFileSync(telemetryFile, "utf8").trim().split("\n");
    const columns = lines.shift()?.split(",") || [];
    return lines.slice(-Math.max(1, Math.min(limit, 2000))).map(line => {
      const values = line.split(",");
      return Object.fromEntries(columns.map((column, index) => [column, values[index] ?? ""]));
    });
  } catch {
    return [];
  }
}
