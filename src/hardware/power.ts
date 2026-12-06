import { execFile } from "child_process";
import path from "path";
import { withI2cLock } from "./i2cLock";

export type PowerReading = {
  address: string;
  voltageV: number | null;
  currentA: number | null;
  powerW: number | null;
  ok: boolean;
  error?: string;
};

const powerMode = process.env.POWER_MODE ||
  (process.env.NODE_ENV === "production" ? "hardware" : "simulated");

function configuredAddresses(): string[] {
  return (process.env.INA260_ADDRESSES || "0x44")
    .split(",")
    .map(value => value.trim().toLowerCase())
    .filter(Boolean);
}

export function getPowerMode(): string {
  return powerMode;
}

export function readPower(): Promise<PowerReading[]> {
  if (powerMode === "disabled") return Promise.resolve([]);
  if (powerMode === "simulated") {
    return Promise.resolve(configuredAddresses().map((address, index) => ({
      address,
      voltageV: 12.1,
      currentA: index === 0 ? 1.25 : 0.4,
      powerW: index === 0 ? 15.125 : 4.84,
      ok: true
    })));
  }

  return withI2cLock(() => new Promise((resolve, reject) => {
    const python = process.env.PYTHON_BIN || "python3";
    const script = path.resolve(process.cwd(), "src/hardware/power.py");
    execFile(python, [script], { timeout: 10000 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr.trim() || error.message));
        return;
      }
      try {
        const parsed = JSON.parse(stdout) as { sensors?: PowerReading[] };
        if (!Array.isArray(parsed.sensors)) throw new Error("Invalid INA260 response");
        resolve(parsed.sensors);
      } catch (parseError) {
        reject(parseError);
      }
    });
  }));
}

export function powerFault(readings: PowerReading[]): string | null {
  if (powerMode === "disabled") return null;
  if (!readings.length || readings.some(reading => !reading.ok)) {
    return "INA260 unavailable";
  }
  const maxCurrent = Number(process.env.POWER_MAX_CURRENT_A || 8);
  const minVoltage = Number(process.env.POWER_MIN_VOLTAGE_V || 1);
  for (const reading of readings) {
    if (reading.currentA !== null && reading.currentA > maxCurrent) {
      return `${reading.address} over-current (${reading.currentA} A)`;
    }
    if (reading.voltageV !== null && reading.voltageV < minVoltage) {
      return `${reading.address} under-voltage (${reading.voltageV} V)`;
    }
  }
  return null;
}
