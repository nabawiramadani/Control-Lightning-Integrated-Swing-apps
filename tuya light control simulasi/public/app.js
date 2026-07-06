const dayNames = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const state = {
  lights: [],
  devices: [],
  schedules: [],
  bookings: [],
  events: [],
  seenEventIds: new Set(),
  switchCode: "switch_led",
  brightnessCode: "bright_value_v2",
  supportsBrightness: false
};

const cloudStatus = document.querySelector("#cloudStatus");
const deviceGrid = document.querySelector("#deviceGrid");
const scheduleDevice = document.querySelector("#scheduleDevice");
const scheduleForm = document.querySelector("#scheduleForm");
const scheduleList = document.querySelector("#scheduleList");
const dayPicker = document.querySelector("#dayPicker");
const refreshBtn = document.querySelector("#refreshBtn");
const bookingForm = document.querySelector("#bookingForm");
const bookingDevice = document.querySelector("#bookingDevice");
const bookingList = document.querySelector("#bookingList");
const logoutBtn = document.querySelector("#logoutBtn");
const eventList = document.querySelector("#eventList");

refreshBtn.addEventListener("click", refreshStatus);
scheduleForm.addEventListener("submit", addSchedule);
bookingForm.addEventListener("submit", addBooking);
logoutBtn.addEventListener("click", logout);

boot();

async function boot() {
  renderDays();
  setDefaultBookingDate();
  await loadConfig();
  await Promise.all([refreshStatus(), loadSchedules(), loadBookings(), loadDeviceEvents(false)]);
  setInterval(() => loadDeviceEvents(true).catch(() => {}), 4_000);
}

async function loadConfig() {
  const config = await api("/api/config");
  state.lights = config.lights || [];
  state.switchCode = config.switchCode || "switch_led";
  state.brightnessCode = config.brightnessCode || "bright_value_v2";
  state.supportsBrightness = Boolean(config.supportsBrightness);
  cloudStatus.textContent = config.configured ? "Cloud siap" : ".env kosong";
  cloudStatus.className = `status-pill ${config.configured ? "ready" : "missing"}`;

  const options = state.lights.map((light) => (
    `<option value="${escapeHtml(optionValue(light))}">${escapeHtml(light.name)}</option>`
  )).join("");
  scheduleDevice.innerHTML = options;
  bookingDevice.innerHTML = options;
}

async function refreshStatus() {
  deviceGrid.innerHTML = `<div class="empty">Memuat status lampu...</div>`;
  const data = await api("/api/status").catch((error) => ({ error: error.message, devices: [] }));
  state.devices = data.devices || [];
  renderDevices(data.error);
}

async function loadSchedules() {
  const data = await api("/api/schedules");
  state.schedules = data.schedules || [];
  renderSchedules();
}

async function loadBookings() {
  const data = await api("/api/bookings");
  state.bookings = data.bookings || [];
  renderBookings();
}

async function loadDeviceEvents(showNew = true) {
  const data = await api("/api/device-events");
  const events = data.events || [];
  const newEvents = events.filter((item) => !state.seenEventIds.has(item.id));
  state.events = events;
  events.forEach((item) => state.seenEventIds.add(item.id));
  renderDeviceEvents();

  if (showNew && newEvents.length) {
    const latest = newEvents[0];
    if (latest.action === "physical_switch_off_booking") {
      flashCloudStatus("Saklar fisik OFF, ON lagi 3 detik");
    } else if (latest.action === "enforce_on") {
      flashCloudStatus("Lampu otomatis ON lagi");
    } else if (latest.action === "physical_switch_off") {
      flashCloudStatus("Saklar fisik OFF");
    }
  }
}

function renderDevices(error) {
  if (error) {
    deviceGrid.innerHTML = `<div class="empty">${escapeHtml(error)}</div>`;
    return;
  }

  if (!state.devices.length) {
    deviceGrid.innerHTML = `<div class="empty">Belum ada lampu. Isi file data/lights.json.</div>`;
    return;
  }

  deviceGrid.innerHTML = state.devices.map((device) => {
    const code = device.code || state.switchCode;
    const isOn = readStatus(device, code) === true;
    const brightness = Number(readStatus(device, state.brightnessCode) || readStatus(device, "bright_value") || 500);
    const brightnessControl = state.supportsBrightness ? `
        <div class="brightness">
          <label>
            <span>Brightness</span>
            <span>${Math.round(brightness / 10)}%</span>
          </label>
          <input type="range" min="10" max="1000" value="${brightness}" step="10" onchange="setBrightness('${escapeAttr(device.id)}', this.value)">
        </div>
      ` : "";

    return `
      <article class="device-card">
        <div class="device-row">
          <div>
            <h2>${escapeHtml(device.name)}</h2>
            <p class="room">${escapeHtml(device.room || "Tanpa ruangan")} - ${escapeHtml(code)} - ${device.online ? "online" : "perlu cek"}</p>
          </div>
          <label class="switch" title="Nyalakan atau matikan lampu">
            <input type="checkbox" ${isOn ? "checked" : ""} onchange="toggleLight('${escapeAttr(device.id)}', this.checked, '${escapeAttr(code)}')">
            <span></span>
          </label>
        </div>
        ${brightnessControl}
      </article>
    `;
  }).join("");
}

function renderDays() {
  dayPicker.innerHTML = dayNames.map((name, index) => `
    <label>
      <input type="checkbox" value="${index}" checked>
      <span>${name}</span>
    </label>
  `).join("");
}

function renderSchedules() {
  if (!state.schedules.length) {
    scheduleList.innerHTML = `<div class="empty">Belum ada jadwal.</div>`;
    return;
  }

  scheduleList.innerHTML = state.schedules.map((schedule) => {
    const light = findLight(schedule.deviceId, schedule.code);
    const days = schedule.days.map((day) => dayNames[day]).join(", ");
    return `
      <div class="schedule-item">
        <div>
          <strong>${schedule.time} - ${schedule.action.toUpperCase()}</strong>
          <small>${escapeHtml(light?.name || schedule.deviceId)} - ${days}</small>
        </div>
        <button class="delete" onclick="deleteSchedule('${escapeAttr(schedule.id)}')">Hapus</button>
      </div>
    `;
  }).join("");
}

function renderBookings() {
  const sorted = [...state.bookings].sort((a, b) => {
    return `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`);
  });

  if (!sorted.length) {
    bookingList.innerHTML = `<div class="empty">Belum ada booking.</div>`;
    return;
  }

  bookingList.innerHTML = sorted.map((booking) => {
    const light = findLight(booking.deviceId, booking.code);
    const endDate = booking.endDate && booking.endDate !== booking.date ? ` ${booking.endDate}` : "";
    const progress = booking.endedAt
      ? `<small class="done">Selesai</small>`
      : booking.startedAt
        ? `<small class="done">Sedang aktif</small>`
        : `<small>Menunggu</small>`;

    return `
      <div class="schedule-item">
        <div>
          <strong>${escapeHtml(booking.title)}</strong>
          <small>${booking.date} ${booking.startTime} -${endDate} ${booking.endTime}</small>
          <small>${escapeHtml(light?.name || booking.deviceId)}</small>
          ${progress}
        </div>
        <button class="delete" onclick="deleteBooking('${escapeAttr(booking.id)}')">Hapus</button>
      </div>
    `;
  }).join("");
}

function renderDeviceEvents() {
  if (!state.events.length) {
    eventList.innerHTML = `<div class="empty">Belum ada event.</div>`;
    return;
  }

  eventList.innerHTML = state.events.slice(0, 6).map((event) => {
    const isEnforced = event.action === "enforce_on";
    const isPending = event.action === "physical_switch_off_booking";
    const title = isEnforced
      ? "Lampu otomatis ON lagi"
      : isPending
        ? "Saklar fisik dimatikan saat booking"
        : "Saklar fisik dimatikan";
    const field = event.fieldName || event.fieldAlias || `${event.deviceId} ${event.code}`;
    const detail = event.reason || (isEnforced ? "Booking masih aktif" : "Tidak ada booking aktif");

    return `
      <div class="event-item ${isEnforced || isPending ? "critical" : ""}">
        <div>
          <strong>${escapeHtml(title)}</strong>
          <small>${escapeHtml(field)} - ${escapeHtml(detail)}</small>
          <small>${formatEventTime(event.createdAt)}</small>
        </div>
      </div>
    `;
  }).join("");
}

async function addSchedule(event) {
  event.preventDefault();
  const form = new FormData(scheduleForm);
  const selected = selectedLight(scheduleDevice);
  const days = [...dayPicker.querySelectorAll("input:checked")].map((input) => Number(input.value));
  await api("/api/schedules", {
    method: "POST",
    body: JSON.stringify({
      deviceId: selected.id,
      code: selected.code,
      time: document.querySelector("#scheduleTime").value,
      action: form.get("action"),
      days
    })
  });
  scheduleForm.reset();
  renderDays();
  await loadSchedules();
}

async function addBooking(event) {
  event.preventDefault();
  const selected = selectedLight(bookingDevice);
  await api("/api/bookings", {
    method: "POST",
    body: JSON.stringify({
      title: document.querySelector("#bookingTitle").value,
      deviceId: selected.id,
      code: selected.code,
      date: document.querySelector("#bookingDate").value,
      startTime: document.querySelector("#bookingStart").value,
      endTime: document.querySelector("#bookingEnd").value
    })
  });
  bookingForm.reset();
  setDefaultBookingDate();
  await loadBookings();
}

async function toggleLight(deviceId, on, code = state.switchCode) {
  await api(`/api/lights/${encodeURIComponent(deviceId)}/toggle`, {
    method: "POST",
    body: JSON.stringify({ on, code })
  });

  if (!on) {
    await api("/api/device-events/status", {
      method: "POST",
      body: JSON.stringify({ deviceId, code, value: false })
    });
    await loadDeviceEvents(true);
  }

  await refreshStatus();
}

async function setBrightness(deviceId, value) {
  await api(`/api/lights/${encodeURIComponent(deviceId)}/brightness`, {
    method: "POST",
    body: JSON.stringify({ value: Number(value) })
  });
  await refreshStatus();
}

async function deleteSchedule(id) {
  await api(`/api/schedules/${encodeURIComponent(id)}`, { method: "DELETE" });
  await loadSchedules();
}

async function deleteBooking(id) {
  await api(`/api/bookings/${encodeURIComponent(id)}`, { method: "DELETE" });
  await loadBookings();
}

async function logout() {
  await fetch("/api/auth/logout", { method: "POST" });
  window.location.href = "/login.html";
}

function readStatus(device, code) {
  return device.status.find((item) => item.code === code)?.value;
}

function optionValue(light) {
  return `${light.id}||${light.code || state.switchCode}`;
}

function selectedLight(select) {
  const [id, code] = select.value.split("||");
  return { id, code: code || state.switchCode };
}

function findLight(deviceId, code = state.switchCode) {
  return state.lights.find((item) => item.id === deviceId && (item.code || state.switchCode) === (code || state.switchCode))
    || state.lights.find((item) => item.id === deviceId);
}

function flashCloudStatus(message) {
  const originalText = cloudStatus.textContent;
  const originalClass = cloudStatus.className;
  cloudStatus.textContent = message;
  cloudStatus.className = "status-pill alert";
  setTimeout(() => {
    cloudStatus.textContent = originalText;
    cloudStatus.className = originalClass;
  }, 3500);
}

function formatEventTime(value) {
  if (!value) return "";
  const date = new Date(value);
  return date.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  const data = await response.json();
  if (response.status === 401) {
    window.location.href = "/login.html";
    throw new Error("Login diperlukan");
  }
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || "Request gagal");
  }
  return data;
}

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeAttr(value = "") {
  return escapeHtml(value).replaceAll("'", "&#039;");
}

function setDefaultBookingDate() {
  const field = document.querySelector("#bookingDate");
  if (!field || field.value) return;
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  field.value = `${year}-${month}-${day}`;
}

window.toggleLight = toggleLight;
window.setBrightness = setBrightness;
window.deleteSchedule = deleteSchedule;
window.deleteBooking = deleteBooking;
