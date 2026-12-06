function byId(id) {
  return document.getElementById(id);
}

async function request(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.error || `Request failed (${response.status})`);
  }
  return response.status === 204 ? null : response.json();
}

function updateTemperature(value) {
  const element = byId("temperature-value");
  if (!element) return;
  const temperature = Number(value);
  element.textContent = Number.isFinite(temperature) ? temperature.toFixed(1) : "--.-";
}

function updatePump(value) {
  const power = Number.isFinite(Number(value)) ? Math.max(0, Math.min(100, Number(value))) : 0;
  if (byId("pump-power")) byId("pump-power").textContent = Math.round(power);
  if (byId("pump-power-bar")) byId("pump-power-bar").style.width = `${power}%`;
  if (!byId("pump-state")) return;

  byId("pump-state").textContent = power > 0 ? "RUNNING" : "OFF";
  byId("pump-state").classList.toggle("on", power > 0);
  byId("pump-state").classList.toggle("off", power === 0);
  byId("pump-description").textContent = power > 0 ? `PWM output at ${Math.round(power)}%` : "Pump stopped";
}

function renderInventory(items, removable = false) {
  const container = byId("inventory");
  if (!container || !Array.isArray(items)) return;
  if (byId("inventory-count")) byId("inventory-count").textContent = items.length;
  container.replaceChildren();

  if (!items.length) {
    container.innerHTML = '<div class="empty-state"><p>No food has been added yet.</p><span>Add an item to begin tracking freezer contents.</span></div>';
    return;
  }

  for (const item of items) {
    const row = document.createElement("div");
    row.className = "inventory-item";
    const details = document.createElement("div");
    details.innerHTML = '<div class="inventory-name"></div><div class="inventory-quantity"></div>';
    details.querySelector(".inventory-name").textContent = item.name || "Unnamed Item";
    details.querySelector(".inventory-quantity").textContent = `Quantity: ${item.quantity}`;
    row.appendChild(details);

    if (removable) {
      const button = document.createElement("button");
      button.className = "danger-button compact-button";
      button.textContent = "Remove";
      button.addEventListener("click", async () => {
        const url = item.source === "rfid" ? `/api/rfid/tags/${item.uid}` : `/api/inventory/${item.id}`;
        await request(url, { method: "DELETE" });
        await loadInventory(true);
      });
      row.appendChild(button);
    }
    container.appendChild(row);
  }
}

async function loadInventory(removable = false) {
  const data = await request("/api/inventory");
  renderInventory(data.inventory, removable);
}

async function refreshStatus() {
  try {
    const data = await request("/api/status");
    updateTemperature(data.temperature);
    updatePump(data.pumpPower);
    if (byId("target-temperature")) byId("target-temperature").textContent = `${data.targetTemperature}°C`;
    const primaryPower = Array.isArray(data.power) ? data.power[0] : null;
    setNumber("power-voltage", primaryPower?.voltageV, 2);
    setNumber("power-current", primaryPower?.currentA, 3);
    setNumber("power-watts", data.totalPowerW, 2);
    setNumber("energy-wh", data.energyWh, 3);
    renderInventory(data.inventory);
    const healthy = data.hardware.temperature === "ok" && data.hardware.pump === "ok" && data.hardware.power !== "error";
    if (byId("system-status")) byId("system-status").textContent = healthy ? "SYSTEM READY" : "CHECK HARDWARE";
  } catch (_error) {
    if (byId("system-status")) byId("system-status").textContent = "CONNECTION LOST";
  }
}

function setNumber(id, value, digits = 1) {
  const element = byId(id);
  const number = Number(value);
  if (element) element.textContent = Number.isFinite(number) ? number.toFixed(digits) : "--";
}

byId("add-food")?.addEventListener("click", () => { window.location.href = "addFood.html"; });
byId("remove-food")?.addEventListener("click", () => { window.location.href = "removeFood.html"; });
byId("rfid-food")?.addEventListener("click", () => { window.location.href = "rfid.html"; });
byId("data-view")?.addEventListener("click", () => { window.location.href = "data.html"; });
byId("Back")?.addEventListener("click", () => { window.location.href = "/"; });

byId("settings-button")?.addEventListener("click", () => byId("system-modal").classList.remove("hidden"));
byId("close-system-modal")?.addEventListener("click", () => byId("system-modal").classList.add("hidden"));
byId("system-modal")?.addEventListener("click", event => {
  if (event.target === byId("system-modal")) byId("system-modal").classList.add("hidden");
});

async function powerAction(action, message) {
  if (!confirm(message)) return;
  await request(`/api/system/${action}`, { method: "POST" });
}
byId("shutdown")?.addEventListener("click", () => powerAction("shutdown", "Shut down Project Freeze?"));
byId("reboot")?.addEventListener("click", () => powerAction("reboot", "Restart Project Freeze?"));

byId("add-food-form")?.addEventListener("submit", async event => {
  event.preventDefault();
  const message = byId("form-message");
  try {
    await request("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: byId("food-name").value, quantity: Number(byId("food-quantity").value) })
    });
    window.location.href = "/";
  } catch (error) {
    message.textContent = error.message;
  }
});

if (byId("temperature-value")) {
  refreshStatus();
  setInterval(refreshStatus, 10000);
} else if (byId("remove-page")) {
  loadInventory(true).catch(error => { byId("form-message").textContent = error.message; });
}

function renderTags(tags) {
  const container = byId("rfid-tags");
  if (!container) return;
  container.replaceChildren();
  if (!tags.length) {
    container.innerHTML = '<div class="empty-state"><p>No tags assigned.</p><span>Scan a tag to begin.</span></div>';
    return;
  }
  for (const tag of tags) {
    const row = document.createElement("div");
    row.className = "inventory-item";
    const details = document.createElement("div");
    details.innerHTML = '<div class="inventory-name"></div><div class="inventory-quantity"></div>';
    details.querySelector(".inventory-name").textContent = tag.name;
    details.querySelector(".inventory-quantity").textContent = `${tag.uid} · Qty ${tag.quantity} · ${tag.present ? "IN" : "OUT"}`;
    const button = document.createElement("button");
    button.className = "danger-button compact-button";
    button.textContent = "Unassign";
    button.addEventListener("click", async () => { await request(`/api/rfid/tags/${tag.uid}`, { method: "DELETE" }); await refreshRfid(); });
    row.append(details, button);
    container.appendChild(row);
  }
}

async function refreshRfid() {
  const data = await request("/api/rfid/status");
  const status = byId("rfid-reader-status");
  if (status) status.textContent = data.error ? `Reader error: ${data.error}` : `${data.transport.toUpperCase()} reader ready${data.firmware ? ` · firmware ${data.firmware}` : ""}`;
  if (byId("rfid-uid") && data.lastScannedUid) byId("rfid-uid").value = data.lastScannedUid;
  renderTags(data.tags || []);
}

byId("rfid-form")?.addEventListener("submit", async event => {
  event.preventDefault();
  try {
    await request("/api/rfid/assign", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uid: byId("rfid-uid").value, name: byId("rfid-name").value, quantity: Number(byId("rfid-quantity").value) })
    });
    byId("form-message").textContent = "Tag assigned. Remove it, then tap again to scan the food in.";
    byId("rfid-name").value = "";
    await refreshRfid();
  } catch (error) { byId("form-message").textContent = error.message; }
});

if (byId("rfid-page")) {
  refreshRfid().catch(error => { byId("rfid-reader-status").textContent = error.message; });
  setInterval(() => refreshRfid().catch(() => {}), 1000);
}

function drawTelemetry(samples) {
  const canvas = byId("telemetry-chart");
  if (!canvas) return;
  const unique = [...new Map(samples.map(sample => [sample.timestamp, sample])).values()];
  const context = canvas.getContext("2d");
  const width = canvas.width, height = canvas.height, pad = 46;
  context.clearRect(0, 0, width, height);
  context.strokeStyle = "#253247"; context.lineWidth = 1;
  for (let i = 0; i <= 4; i++) { const y = pad + (height - pad * 2) * i / 4; context.beginPath(); context.moveTo(pad, y); context.lineTo(width - pad, y); context.stroke(); }
  const series = [
    { key: "temperature_c", color: "#50a9ff", min: -30, max: 20 },
    { key: "pump_command_percent", color: "#56d890", min: 0, max: 100 },
    { key: "total_power_w", color: "#ffbd5b", min: 0, max: Math.max(20, ...unique.map(value => Number(value.total_power_w) || 0)) }
  ];
  for (const item of series) {
    context.strokeStyle = item.color; context.lineWidth = 3; context.beginPath(); let started = false;
    unique.forEach((sample, index) => {
      const value = Number(sample[item.key]); if (!Number.isFinite(value)) return;
      const x = pad + (width - pad * 2) * index / Math.max(1, unique.length - 1);
      const y = height - pad - (height - pad * 2) * Math.max(0, Math.min(1, (value - item.min) / (item.max - item.min)));
      if (!started) { context.moveTo(x, y); started = true; } else context.lineTo(x, y);
    });
    context.stroke();
  }
  byId("graph-message").textContent = unique.length ? `${unique.length} samples` : "Waiting for data";
}

async function refreshDataPage() {
  const [status, history] = await Promise.all([request("/api/status"), request("/api/telemetry/recent?limit=240")]);
  setNumber("data-temp", status.temperature, 1); setNumber("data-pump", status.pumpCommandPercent, 0);
  setNumber("data-power", status.totalPowerW, 2); setNumber("data-energy", status.energyWh, 3);
  drawTelemetry(history.samples || []);
  const active = status.test.activeSessionId;
  byId("test-state").textContent = active ? `Recording ${active}` : "Not recording a named test";
  const download = byId("session-download");
  if (download && status.test.lastSessionId) {
    download.href = `/api/telemetry/export?session=${encodeURIComponent(status.test.lastSessionId)}`;
    download.classList.remove("hidden");
  }
}

byId("start-test")?.addEventListener("click", async () => { await request("/api/test/start", { method: "POST" }); await refreshDataPage(); });
byId("stop-test")?.addEventListener("click", async () => { await request("/api/test/stop", { method: "POST" }); await refreshDataPage(); });
if (byId("data-page")) { refreshDataPage().catch(error => { byId("graph-message").textContent = error.message; }); setInterval(() => refreshDataPage().catch(() => {}), 5000); }

function initializeScreenSleep() {
  let overlay = byId("screen-sleep");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "screen-sleep";
    overlay.className = "screen-sleep hidden";
    overlay.setAttribute("aria-label", "Tap to wake");
    overlay.innerHTML = "<span>PROJECT FREEZE</span>";
    document.body.appendChild(overlay);
  }
  const selector = byId("screen-timeout");
  const stored = localStorage.getItem("projectFreezeScreenTimeout") || "300000";
  if (selector) selector.value = stored;
  let timer;
  const arm = () => {
    clearTimeout(timer);
    const delay = Number(localStorage.getItem("projectFreezeScreenTimeout") || "300000");
    if (delay > 0 && overlay.classList.contains("hidden")) timer = setTimeout(() => overlay.classList.remove("hidden"), delay);
  };
  overlay.addEventListener("pointerdown", event => { event.preventDefault(); event.stopPropagation(); overlay.classList.add("hidden"); arm(); });
  for (const eventName of ["pointerdown", "keydown"]) document.addEventListener(eventName, event => { if (event.target !== overlay) arm(); }, { passive: true });
  selector?.addEventListener("change", () => { localStorage.setItem("projectFreezeScreenTimeout", selector.value); arm(); });
  arm();
}
initializeScreenSleep();
