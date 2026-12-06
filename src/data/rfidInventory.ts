import fs from "fs";
import path from "path";

export type RfidTag = {
  uid: string;
  name: string;
  quantity: number;
  present: boolean;
  assignedAt: string;
  lastSeenAt: string | null;
};

export type RfidEvent = {
  timestamp: string;
  uid: string;
  name: string;
  action: "in" | "out";
  quantity: number;
};

const tagsFile = process.env.RFID_FILE || path.resolve(process.cwd(), "data/rfid-tags.json");
const eventsFile = process.env.RFID_EVENTS_FILE || path.resolve(process.cwd(), "data/rfid-events.csv");

function normalizeUid(uid: string): string {
  return uid.replace(/[^0-9a-f]/gi, "").toUpperCase();
}

function loadTags(): RfidTag[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(tagsFile, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error("RFID tag load failed:", error);
    return [];
  }
}

const tags = loadTags();

function saveTags(): void {
  fs.mkdirSync(path.dirname(tagsFile), { recursive: true });
  const temporary = `${tagsFile}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(tags, null, 2));
  fs.renameSync(temporary, tagsFile);
}

function csv(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function recordEvent(event: RfidEvent): void {
  fs.mkdirSync(path.dirname(eventsFile), { recursive: true });
  if (!fs.existsSync(eventsFile)) {
    fs.appendFileSync(eventsFile, "timestamp,uid,food,action,quantity\n");
  }
  fs.appendFileSync(eventsFile, [event.timestamp, event.uid, event.name, event.action, event.quantity].map(csv).join(",") + "\n");
}

export function getTags(): RfidTag[] {
  return tags.map(tag => ({ ...tag }));
}

export function assignTag(uidInput: string, name: string, quantity: number): RfidTag {
  const uid = normalizeUid(uidInput);
  if (!uid) throw new Error("A valid RFID UID is required");
  if (!name.trim()) throw new Error("A food name is required");
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error("Quantity must be a positive whole number");

  const existing = tags.find(tag => tag.uid === uid);
  if (existing) {
    existing.name = name.trim();
    existing.quantity = quantity;
    saveTags();
    return { ...existing };
  }
  const tag: RfidTag = {
    uid,
    name: name.trim(),
    quantity,
    present: false,
    assignedAt: new Date().toISOString(),
    lastSeenAt: null
  };
  tags.push(tag);
  saveTags();
  return { ...tag };
}

export function processTagScan(uidInput: string, now = new Date()): RfidEvent | null {
  const uid = normalizeUid(uidInput);
  const tag = tags.find(candidate => candidate.uid === uid);
  if (!tag) return null;
  const debounceMs = Number(process.env.RFID_DEBOUNCE_MS || 3000);
  if (tag.lastSeenAt && now.getTime() - new Date(tag.lastSeenAt).getTime() < debounceMs) return null;
  tag.present = !tag.present;
  tag.lastSeenAt = now.toISOString();
  const event: RfidEvent = {
    timestamp: tag.lastSeenAt,
    uid: tag.uid,
    name: tag.name,
    action: tag.present ? "in" : "out",
    quantity: tag.quantity
  };
  saveTags();
  recordEvent(event);
  return event;
}

export function removeTag(uidInput: string): boolean {
  const uid = normalizeUid(uidInput);
  const index = tags.findIndex(tag => tag.uid === uid);
  if (index < 0) return false;
  tags.splice(index, 1);
  saveTags();
  return true;
}

export function getRfidEventsFile(): string {
  return eventsFile;
}
