import { execFile } from "child_process";
import path from "path";
import { withI2cLock } from "./i2cLock";

export type RfidScan = { uid: string | null; transport: string; firmware: string };

export function getRfidTransport(): string {
  return (process.env.RFID_TRANSPORT || "i2c").toLowerCase();
}

export function scanRfid(timeoutSeconds = 0.8): Promise<RfidScan> {
  const transport = getRfidTransport();
  if (transport === "disabled") {
    return Promise.resolve({ uid: null, transport, firmware: "disabled" });
  }
  return withI2cLock(() => new Promise((resolve, reject) => {
    const python = process.env.PYTHON_BIN || "python3";
    const script = path.resolve(process.cwd(), "src/hardware/rfid.py");
    execFile(python, [script, timeoutSeconds.toString()], { timeout: 15000 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr.trim() || error.message));
        return;
      }
      try {
        const parsed = JSON.parse(stdout) as RfidScan;
        if (parsed.uid !== null && typeof parsed.uid !== "string") throw new Error("Invalid PN532 response");
        resolve(parsed);
      } catch (parseError) {
        reject(parseError);
      }
    });
  }));
}
