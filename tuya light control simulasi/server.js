import crypto from "node:crypto";
import fs from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
loadDotEnv(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT || 4177);
const TUYA_ENDPOINT = (process.env.TUYA_ENDPOINT || "https://openapi.tuyaus.com").replace(/\/$/, "");
const TUYA_CLIENT_ID = process.env.TUYA_CLIENT_ID || "";
const TUYA_CLIENT_SECRET = process.env.TUYA_CLIENT_SECRET || "";
const TUYA_LIGHTS_FILE = resolveAppPath(process.env.LIGHTS_FILE || process.env.TUYA_LIGHTS_FILE || "./data/lights.json");
const SCHEDULES_FILE = path.join(__dirname, "data", "schedules.json");
const BOOKINGS_FILE = path.join(__dirname, "data", "bookings.json");
const SWITCH_CODE = process.env.TUYA_SWITCH_CODE || "switch_led";
const BRIGHTNESS_CODE = process.env.TUYA_BRIGHTNESS_CODE || "bright_value_v2";
const APP_PASSWORD = process.env.APP_PASSWORD || "";
const APP_SESSION_SECRET = process.env.APP_SESSION_SECRET || TUYA_CLIENT_SECRET || crypto.randomBytes(32).toString("hex");
const TUYA_EVENT_SECRET = process.env.TUYA_EVENT_SECRET || "";
const TUYA_MQ_ENABLED = process.env.TUYA_MQ_ENABLED === "true";
const TUYA_MQ_ACCESS_ID = process.env.TUYA_MQ_ACCESS_ID || TUYA_CLIENT_ID;
const TUYA_MQ_ACCESS_SECRET = process.env.TUYA_MQ_ACCESS_SECRET || TUYA_CLIENT_SECRET;
const TUYA_MQ_URL = process.env.TUYA_MQ_URL || "wss://mqe-sg.iotbing.com:8285/";
const TUYA_MQ_ENV = (process.env.TUYA_MQ_ENV || "test").toLowerCase();
const DEVICE_PROVIDER = (process.env.DEVICE_PROVIDER || "mqtt").toLowerCase();
const MQTT_ENABLED = DEVICE_PROVIDER === "mqtt" || process.env.MQTT_ENABLED === "true";
const MQTT_BROKER_URL = process.env.MQTT_BROKER_URL || "mqtt://127.0.0.1:1883";
const MQTT_USERNAME = process.env.MQTT_USERNAME || "";
const MQTT_PASSWORD = process.env.MQTT_PASSWORD || "";
const MQTT_CLIENT_ID = process.env.MQTT_CLIENT_ID || `swing-light-backend-${crypto.randomUUID()}`;
const MQTT_COMMAND_TOPIC_TEMPLATE = process.env.MQTT_COMMAND_TOPIC_TEMPLATE || "swing/{deviceId}/{code}/set";
const MQTT_STATUS_TOPIC_TEMPLATE = process.env.MQTT_STATUS_TOPIC_TEMPLATE || "swing/{deviceId}/{code}/state";
const MQTT_STATUS_SUBSCRIBE_TOPIC = process.env.MQTT_STATUS_SUBSCRIBE_TOPIC || MQTT_STATUS_TOPIC_TEMPLATE.replaceAll("{deviceId}", "+").replaceAll("{code}", "+");
const MQTT_PAYLOAD_ON = process.env.MQTT_PAYLOAD_ON || "ON";
const MQTT_PAYLOAD_OFF = process.env.MQTT_PAYLOAD_OFF || "OFF";
const MQTT_JSON_PAYLOAD = process.env.MQTT_JSON_PAYLOAD === "true";
const WEB_MQTT_BROKER_URL = process.env.WEB_MQTT_BROKER_URL || "ws://18.140.238.97:8083/mqtt";
const WEB_MQTT_BASE_TOPIC = process.env.WEB_MQTT_BASE_TOPIC || "obk53C95DD4";
const WEB_MQTT_CHANNEL = process.env.WEB_MQTT_CHANNEL || "1";
const WEB_MQTT_USERNAME = process.env.WEB_MQTT_USERNAME || "";
const WEB_MQTT_PASSWORD = process.env.WEB_MQTT_PASSWORD || "";
const SESSION_COOKIE = "tuya_light_session";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

let tokenCache = { accessToken: "", expireAt: 0 };
let lastAutomationMinute = "";
let deviceEventLog = [];
let mqStatus = {
  enabled: TUYA_MQ_ENABLED,
  connected: false,
  env: TUYA_MQ_ENV,
  url: TUYA_MQ_URL,
  connections: {},
  lastMessageAt: "",
  lastError: ""
};
let mqttClient = null;
let mqttStatus = {
  enabled: MQTT_ENABLED,
  connected: false,
  brokerUrl: MQTT_BROKER_URL,
  subscribeTopic: MQTT_STATUS_SUBSCRIBE_TOPIC,
  lastMessageAt: "",
  lastError: ""
};
let mqttDeviceStatus = new Map();

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host}`);

    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }

    if (url.pathname === "/" && !isAuthenticated(req)) {
      redirect(res, "/login.html");
      return;
    }

    if (url.pathname === "/login.html" && isAuthenticated(req)) {
      redirect(res, "/");
      return;
    }

    await serveStatic(res, url.pathname);
  } catch (error) {
    sendJson(res, 500, { ok: false, error: error.message || "Server error" });
  }
});

server.listen(PORT, () => {
  console.log(`Light Control running at http://localhost:${PORT} (${DEVICE_PROVIDER})`);
});

if (DEVICE_PROVIDER === "tuya") {
  startTuyaMessageQueue();
}
startMqttBridge();

setInterval(() => {
  runAutomation().catch((error) => {
    console.error("Automation error:", error.message);
  });
}, 5_000);

async function handleApi(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/auth/status") {
    sendJson(res, 200, {
      ok: true,
      authenticated: isAuthenticated(req),
      loginEnabled: Boolean(APP_PASSWORD)
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/auth/login") {
    const body = await readBody(req);
    if (!APP_PASSWORD) {
      sendJson(res, 503, { ok: false, error: "APP_PASSWORD belum diisi di .env" });
      return;
    }

    if (!safeEqual(String(body.password || ""), APP_PASSWORD)) {
      sendJson(res, 401, { ok: false, error: "Password salah" });
      return;
    }

    setSessionCookie(res);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/auth/logout") {
    clearSessionCookie(res);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/device-events/status") {
    if (!isAuthenticated(req)) {
      if (!TUYA_EVENT_SECRET) {
        sendJson(res, 401, { ok: false, error: "TUYA_EVENT_SECRET belum diisi" });
        return;
      }

      if (req.headers["x-event-secret"] !== TUYA_EVENT_SECRET) {
        sendJson(res, 401, { ok: false, error: "Event secret tidak valid" });
        return;
      }
    }

    const body = await readBody(req);
    const results = await handleIncomingDeviceStatusPayload(body);
    sendJson(res, 200, {
      ok: true,
      results,
      ...(results[results.length - 1] || { action: "ignored", reason: "Payload event tidak berisi perubahan status switch" })
    });
    return;
  }

  if (!isAuthenticated(req)) {
    sendJson(res, 401, { ok: false, error: "Login diperlukan" });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/device-events") {
    sendJson(res, 200, { ok: true, events: deviceEventLog.slice(0, 30) });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/mq/status") {
    sendJson(res, 200, { ok: true, mq: publicMqStatus() });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/fields") {
    const fields = await readLights();
    const statuses = await Promise.all(fields.map(async (field) => {
      try {
        const status = await getDeviceStatus(field.id);
        return publicField(field, status);
      } catch (error) {
        return { ...publicField(field, []), online: false, error: error.message };
      }
    }));
    sendJson(res, 200, { ok: true, fields: statuses });
    return;
  }

  const fieldToggleMatch = url.pathname.match(/^\/api\/fields\/([^/]+)\/toggle$/);
  if (req.method === "POST" && fieldToggleMatch) {
    const field = await findFieldByAlias(fieldToggleMatch[1]);
    const body = await readBody(req);
    const result = await sendDeviceCommands(field.id, [{ code: field.code || SWITCH_CODE, value: Boolean(body.on) }]);
    sendJson(res, 200, { ok: true, field: publicField(field), result });
    return;
  }

  const fieldStatusMatch = url.pathname.match(/^\/api\/fields\/([^/]+)\/status$/);
  if (req.method === "GET" && fieldStatusMatch) {
    const field = await findFieldByAlias(fieldStatusMatch[1]);
    const status = await getDeviceStatus(field.id);
    sendJson(res, 200, { ok: true, field: publicField(field, status) });
    return;
  }

  const fieldBookingMatch = url.pathname.match(/^\/api\/fields\/([^/]+)\/bookings$/);
  if (req.method === "POST" && fieldBookingMatch) {
    const field = await findFieldByAlias(fieldBookingMatch[1]);
    const body = await readBody(req);
    const bookings = await readBookings();
    const booking = normalizeBooking({
      ...body,
      deviceId: field.id,
      code: field.code || SWITCH_CODE,
      fieldAlias: field.alias,
      title: body.title || `${field.name} Booking`
    });
    ensureNoBookingOverlap(bookings, booking);
    bookings.push(booking);
    await writeBookings(bookings);
    sendJson(res, 201, { ok: true, booking: publicBooking(booking, field) });
    return;
  }

  const fieldScheduleMatch = url.pathname.match(/^\/api\/fields\/([^/]+)\/schedules$/);
  if (req.method === "POST" && fieldScheduleMatch) {
    const field = await findFieldByAlias(fieldScheduleMatch[1]);
    const body = await readBody(req);
    const schedules = await readSchedules();
    const schedule = normalizeSchedule({
      ...body,
      deviceId: field.id,
      code: field.code || SWITCH_CODE,
      fieldAlias: field.alias
    });
    schedules.push(schedule);
    await writeSchedules(schedules);
    sendJson(res, 201, { ok: true, schedule: publicSchedule(schedule, field) });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/config") {
    const lights = await readLights();
    sendJson(res, 200, {
      ok: true,
      provider: "mqtt",
      configured: true,
      mqtt: publicMqttStatus(),
      webMqtt: publicWebMqttConfig(),
      switchCode: SWITCH_CODE,
      brightnessCode: BRIGHTNESS_CODE,
      supportsBrightness: Boolean(process.env.TUYA_ENABLE_BRIGHTNESS === "true"),
      lights
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/status") {
    const lights = await readLights();
    const statuses = await Promise.all(lights.map(async (light) => {
      try {
        const status = await getDeviceStatus(light.id);
        return { ...light, online: status.length > 0, status };
      } catch (error) {
        return { ...light, online: false, error: error.message, status: [] };
      }
    }));
    sendJson(res, 200, { ok: true, devices: statuses });
    return;
  }

  const commandMatch = url.pathname.match(/^\/api\/lights\/([^/]+)\/(toggle|brightness|command)$/);
  if (req.method === "POST" && commandMatch) {
    const [, deviceId, action] = commandMatch;
    const body = await readBody(req);
    let commands;

    if (action === "toggle") {
      commands = [{ code: body.code || SWITCH_CODE, value: Boolean(body.on) }];
    } else if (action === "brightness") {
      const value = Math.max(10, Math.min(1000, Number(body.value)));
      commands = [{ code: body.code || BRIGHTNESS_CODE, value }];
    } else {
      commands = Array.isArray(body.commands) ? body.commands : [{ code: body.code, value: body.value }];
    }

    const result = await sendDeviceCommands(deviceId, commands);
    sendJson(res, 200, { ok: true, result });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/schedules") {
    sendJson(res, 200, { ok: true, schedules: await readSchedules() });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/schedules") {
    const body = await readBody(req);
    const schedules = await readSchedules();
    const schedule = normalizeSchedule(body);
    schedules.push(schedule);
    await writeSchedules(schedules);
    sendJson(res, 201, { ok: true, schedule });
    return;
  }

  const scheduleMatch = url.pathname.match(/^\/api\/schedules\/([^/]+)$/);
  if (scheduleMatch && req.method === "DELETE") {
    const id = scheduleMatch[1];
    const schedules = (await readSchedules()).filter((item) => item.id !== id);
    await writeSchedules(schedules);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/bookings") {
    sendJson(res, 200, { ok: true, bookings: await readBookings() });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/bookings") {
    const body = await readBody(req);
    const bookings = await readBookings();
    const booking = normalizeBooking(body);
    ensureNoBookingOverlap(bookings, booking);
    bookings.push(booking);
    await writeBookings(bookings);
    sendJson(res, 201, { ok: true, booking });
    return;
  }

  const bookingMatch = url.pathname.match(/^\/api\/bookings\/([^/]+)$/);
  if (bookingMatch && req.method === "DELETE") {
    const id = bookingMatch[1];
    const bookings = (await readBookings()).filter((item) => item.id !== id);
    await writeBookings(bookings);
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 404, { ok: false, error: "Route tidak ditemukan" });
}

async function sendDeviceCommands(deviceId, commands) {
  if (!deviceId) throw new Error("Device ID kosong");
  if (!commands?.length || commands.some((command) => !command.code)) {
    throw new Error("Command tidak valid");
  }

  if (DEVICE_PROVIDER === "mqtt") {
    return sendMqttCommands(deviceId, commands);
  }

  return sendTuyaCommands(deviceId, commands);
}

async function sendTuyaCommands(deviceId, commands) {
  return tuyaRequest("POST", `/v1.0/iot-03/devices/${deviceId}/commands`, { commands });
}

async function tuyaRequest(method, requestPath, body) {
  if (!TUYA_CLIENT_ID || !TUYA_CLIENT_SECRET) {
    throw new Error("TUYA_CLIENT_ID dan TUYA_CLIENT_SECRET belum diisi di .env");
  }

  const accessToken = requestPath.startsWith("/v1.0/token") ? "" : await getAccessToken();
  const bodyText = body ? JSON.stringify(body) : "";
  const timestamp = Date.now().toString();
  const contentHash = crypto.createHash("sha256").update(bodyText).digest("hex");
  const stringToSign = [method.toUpperCase(), contentHash, "", requestPath].join("\n");
  const signPayload = TUYA_CLIENT_ID + accessToken + timestamp + stringToSign;
  const sign = crypto.createHmac("sha256", TUYA_CLIENT_SECRET).update(signPayload).digest("hex").toUpperCase();

  const response = await fetch(TUYA_ENDPOINT + requestPath, {
    method,
    headers: {
      "client_id": TUYA_CLIENT_ID,
      "access_token": accessToken,
      "sign": sign,
      "t": timestamp,
      "sign_method": "HMAC-SHA256",
      "Content-Type": "application/json"
    },
    body: bodyText || undefined
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) {
    throw new Error(data.msg || data.message || `Tuya API error ${response.status}`);
  }
  return data;
}

async function getAccessToken() {
  if (tokenCache.accessToken && Date.now() < tokenCache.expireAt) {
    return tokenCache.accessToken;
  }

  const data = await tuyaRequest("GET", "/v1.0/token?grant_type=1");
  tokenCache = {
    accessToken: data.result.access_token,
    expireAt: Date.now() + Math.max(60, Number(data.result.expire_time || 3600) - 120) * 1000
  };
  return tokenCache.accessToken;
}

async function runAutomation() {
  const now = new Date();
  const minuteKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()} ${now.getHours()}:${now.getMinutes()}`;
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  if (minuteKey !== lastAutomationMinute) {
    lastAutomationMinute = minuteKey;
    await runDueSchedules(now, hhmm);
    await runBookingTransitions(now);
  }
}

async function runDueSchedules(now, hhmm) {
  const day = now.getDay();
  const schedules = await readSchedules();
  const due = schedules.filter((item) => item.enabled && item.time === hhmm && item.days.includes(day));

  await Promise.allSettled(due.map((item) => {
    const commands = [{ code: item.code || SWITCH_CODE, value: item.action === "on" }];
    return sendDeviceCommands(item.deviceId, commands);
  }));
}

async function runBookingTransitions(now) {
  const currentMinute = dateToDayNumber(formatDate(now)) * 1440 + now.getHours() * 60 + now.getMinutes();
  const bookings = await readBookings();
  let changed = false;

  const actions = bookings.flatMap((booking) => {
    if (!booking.enabled) return [];

    const due = [];
    if (!booking.endedAt && currentMinute >= bookingEndMinute(booking)) {
      due.push({ booking, field: "endedAt", on: false });
    } else if (!booking.startedAt && currentMinute >= bookingStartMinute(booking)) {
      due.push({ booking, field: "startedAt", on: true });
    }
    return due;
  });

  const results = await Promise.allSettled(actions.map((action) => {
    const commands = [{ code: action.booking.code || SWITCH_CODE, value: action.on }];
    return sendDeviceCommands(action.booking.deviceId, commands);
  }));

  results.forEach((result, index) => {
    if (result.status !== "fulfilled") return;
    actions[index].booking[actions[index].field] = new Date().toISOString();
    changed = true;
  });

  if (changed) {
    await writeBookings(bookings);
  }
}

function startTuyaMessageQueue() {
  if (!TUYA_MQ_ENABLED) return;

  if (!TUYA_MQ_ACCESS_ID || !TUYA_MQ_ACCESS_SECRET) {
    mqStatus.lastError = "TUYA_MQ_ACCESS_ID/TUYA_MQ_ACCESS_SECRET belum diisi";
    console.warn("Tuya MQ disabled:", mqStatus.lastError);
    return;
  }

  let TuyaWebsocket;
  try {
    TuyaWebsocket = require("tuya-pulsar").default;
  } catch (error) {
    mqStatus.lastError = `Package tuya-pulsar belum terpasang: ${error.message}`;
    console.warn("Tuya MQ disabled:", mqStatus.lastError);
    return;
  }

  const envNames = TUYA_MQ_ENV === "both" ? ["test", "prod"] : [TUYA_MQ_ENV === "prod" ? "prod" : "test"];
  for (const envName of envNames) {
    startTuyaMessageQueueClient(TuyaWebsocket, envName);
  }
}

function startTuyaMessageQueueClient(TuyaWebsocket, envName) {
  const env = envName === "prod" ? TuyaWebsocket.env.PROD : TuyaWebsocket.env.TEST;
  mqStatus.connections[envName] = {
    connected: false,
    lastMessageAt: "",
    lastError: ""
  };

  const client = new TuyaWebsocket({
    accessId: TUYA_MQ_ACCESS_ID,
    accessKey: TUYA_MQ_ACCESS_SECRET,
    url: TUYA_MQ_URL,
    env,
    maxRetryTimes: 100,
    retryTimeout: 2_000,
    logger: (level, ...args) => {
      if (level === "ERROR") {
        console.error("Tuya MQ:", args.map((item) => typeof item === "string" ? item : JSON.stringify(item)).join(" "));
      }
    }
  });

  client.open(() => {
    mqStatus.connections[envName].connected = true;
    mqStatus.connections[envName].lastError = "";
    mqStatus.connected = true;
    mqStatus.lastError = "";
    console.log(`Tuya MQ connected (${envName})`);
  });

  client.reconnect(() => {
    mqStatus.connections[envName].connected = true;
    mqStatus.connections[envName].lastError = "";
    mqStatus.connected = true;
    mqStatus.lastError = "";
    console.log(`Tuya MQ reconnected (${envName})`);
  });

  client.close(() => {
    mqStatus.connections[envName].connected = false;
    mqStatus.connected = Object.values(mqStatus.connections).some((connection) => connection.connected);
  });

  client.error((_ws, error) => {
    const message = error?.message || String(error);
    mqStatus.connections[envName].connected = false;
    mqStatus.connections[envName].lastError = message;
    mqStatus.connected = Object.values(mqStatus.connections).some((connection) => connection.connected);
    mqStatus.lastError = message;
    console.error(`Tuya MQ error (${envName}):`, message);
  });

  client.message(async (_ws, message) => {
    const receivedAt = new Date().toISOString();
    mqStatus.connections[envName].lastMessageAt = receivedAt;
    mqStatus.lastMessageAt = receivedAt;
    try {
      await handleTuyaMqMessage(message);
      if (message?.messageId) client.ackMessage(message.messageId);
    } catch (error) {
      mqStatus.connections[envName].lastError = error.message;
      mqStatus.lastError = error.message;
      console.error(`Tuya MQ message error (${envName}):`, error.message);
    }
  });

  client.start();
}

function startMqttBridge() {
  if (!MQTT_ENABLED) return;

  let mqtt;
  try {
    mqtt = require("mqtt");
  } catch (error) {
    mqttStatus.lastError = `Package mqtt belum terpasang: ${error.message}`;
    console.warn("MQTT disabled:", mqttStatus.lastError);
    return;
  }

  mqttClient = mqtt.connect(MQTT_BROKER_URL, {
    clientId: MQTT_CLIENT_ID,
    username: MQTT_USERNAME || undefined,
    password: MQTT_PASSWORD || undefined,
    reconnectPeriod: 2_000,
    connectTimeout: 10_000
  });

  mqttClient.on("connect", () => {
    mqttStatus.connected = true;
    mqttStatus.lastError = "";
    mqttClient.subscribe(MQTT_STATUS_SUBSCRIBE_TOPIC, (error) => {
      if (error) {
        mqttStatus.lastError = error.message;
        console.error("MQTT subscribe error:", error.message);
        return;
      }
      console.log(`MQTT connected. Subscribed to ${MQTT_STATUS_SUBSCRIBE_TOPIC}`);
    });
  });

  mqttClient.on("reconnect", () => {
    mqttStatus.connected = false;
  });

  mqttClient.on("close", () => {
    mqttStatus.connected = false;
  });

  mqttClient.on("error", (error) => {
    mqttStatus.connected = false;
    mqttStatus.lastError = error.message;
    console.error("MQTT error:", error.message);
  });

  mqttClient.on("message", async (topic, payload) => {
    mqttStatus.lastMessageAt = new Date().toISOString();
    try {
      const events = parseMqttStatusEvents(topic, payload.toString());
      for (const event of events) {
        await handleDeviceStatusEvent(event);
      }
    } catch (error) {
      mqttStatus.lastError = error.message;
      console.error("MQTT message error:", error.message);
    }
  });
}

async function sendMqttCommands(deviceId, commands) {
  if (!mqttClient || !mqttStatus.connected) {
    throw new Error("MQTT broker belum connected");
  }

  const published = [];
  for (const command of commands) {
    const topic = renderMqttTopic(MQTT_COMMAND_TOPIC_TEMPLATE, deviceId, command.code);
    const payload = buildMqttCommandPayload(deviceId, command);
    await mqttPublish(topic, payload);
    setMqttCachedStatus(deviceId, command.code, Boolean(command.value), true);
    published.push({ topic, payload: maskMqttPayload(payload), code: command.code, value: Boolean(command.value) });
  }

  return { provider: "mqtt", published };
}

function mqttPublish(topic, payload) {
  return new Promise((resolve, reject) => {
    mqttClient.publish(topic, payload, { qos: 1, retain: false }, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function buildMqttCommandPayload(deviceId, command) {
  const value = Boolean(command.value);
  if (MQTT_JSON_PAYLOAD) {
    return JSON.stringify({ deviceId, code: command.code, value });
  }
  return value ? MQTT_PAYLOAD_ON : MQTT_PAYLOAD_OFF;
}

function parseMqttStatusEvents(topic, payloadText) {
  const parsed = parseEventData(payloadText);
  const topicParts = parseMqttStatusTopic(topic);

  if (parsed && typeof parsed === "object") {
    return normalizeDeviceStatusEvents({
      ...parsed,
      deviceId: parsed.deviceId || parsed.devId || topicParts.deviceId,
      code: parsed.code || parsed.dpCode || topicParts.code,
      value: parsed.value ?? parsed.state ?? parsed.on
    });
  }

  if (!topicParts.deviceId || !topicParts.code) return [];
  return [{
    deviceId: topicParts.deviceId,
    code: topicParts.code,
    value: parseMqttSwitchValue(payloadText)
  }];
}

function parseMqttStatusTopic(topic) {
  const matcher = mqttTopicTemplateToRegex(MQTT_STATUS_TOPIC_TEMPLATE);
  const match = topic.match(matcher);
  if (!match?.groups) return { deviceId: "", code: "" };
  return {
    deviceId: match.groups.deviceId || "",
    code: normalizeStatusCode(match.groups.code || "")
  };
}

function mqttTopicTemplateToRegex(template) {
  const escaped = template
    .split("/")
    .map((part) => {
      if (part === "{deviceId}") return "(?<deviceId>[^/]+)";
      if (part === "{code}") return "(?<code>[^/]+)";
      return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  return new RegExp(`^${escaped}$`);
}

function parseMqttSwitchValue(value) {
  const normalized = String(value).trim().toLowerCase();
  if (["1", "on", "true", "yes"].includes(normalized)) return true;
  if (["0", "off", "false", "no"].includes(normalized)) return false;
  return value;
}

function renderMqttTopic(template, deviceId, code) {
  return template
    .replaceAll("{deviceId}", encodeURIComponent(deviceId))
    .replaceAll("{code}", encodeURIComponent(code));
}

function mqttStatusKey(deviceId, code) {
  return `${deviceId}::${code || SWITCH_CODE}`;
}

function setMqttCachedStatus(deviceId, code, value, online = true) {
  mqttDeviceStatus.set(mqttStatusKey(deviceId, code), {
    code: code || SWITCH_CODE,
    value,
    online,
    updatedAt: new Date().toISOString()
  });
}

function maskMqttPayload(payload) {
  return typeof payload === "string" && payload.length > 120 ? `${payload.slice(0, 120)}...` : payload;
}

async function handleTuyaMqMessage(message) {
  const candidates = [
    message?.payload?.data,
    message?.payload,
    message?.data,
    message
  ].filter(Boolean);

  let results = [];
  for (const candidate of candidates) {
    results = await handleIncomingDeviceStatusPayload(candidate);
    if (results.length) break;
  }

  if (!results.length) {
    addDeviceEventLog({
      action: "ignored",
      reason: "MQ message bukan status switch",
      deviceId: "",
      code: "",
      value: ""
    });
  }
}

async function handleIncomingDeviceStatusPayload(payload) {
  const events = normalizeDeviceStatusEvents(payload);
  const results = [];
  for (const event of events) {
    results.push(await handleDeviceStatusEvent(event));
  }
  return results;
}

async function handleDeviceStatusEvent(event) {
  const deviceId = String(event.deviceId || event.devId || event.device_id || "");
  const code = String(event.code || event.dpCode || event.dp_code || SWITCH_CODE);
  const value = event.value;

  if (!deviceId || !code) {
    throw new Error("Event perlu deviceId dan code");
  }

  if (DEVICE_PROVIDER === "mqtt") {
    setMqttCachedStatus(deviceId, code, value, true);
  }

  const field = await findFieldByDeviceAndCode(deviceId, code).catch(() => null);

  if (value !== false) {
    const ignored = {
      action: "ignored",
      reason: "Status bukan OFF",
      deviceId,
      code,
      value,
      fieldAlias: field?.alias || "",
      fieldName: field?.name || ""
    };
    addDeviceEventLog(ignored);
    return ignored;
  }

  const now = event.now ? new Date(event.now) : new Date();
  const currentMinute = dateToDayNumber(formatDate(now)) * 1440 + now.getHours() * 60 + now.getMinutes();
  const bookings = await readBookings();
  const activeBooking = bookings.find((booking) => {
    if (!booking.enabled || booking.endedAt) return false;
    if (booking.deviceId !== deviceId) return false;
    if ((booking.code || SWITCH_CODE) !== code) return false;
    return bookingStartMinute(booking) <= currentMinute && currentMinute < bookingEndMinute(booking);
  });

  if (!activeBooking) {
    const ignored = {
      action: "physical_switch_off",
      reason: "Tidak ada booking aktif",
      deviceId,
      code,
      value,
      fieldAlias: field?.alias || "",
      fieldName: field?.name || ""
    };
    addDeviceEventLog(ignored);
    return ignored;
  }

  const detected = {
    action: "physical_switch_off_booking",
    reason: "Booking masih aktif, lampu akan ON lagi dalam 3 detik",
    bookingId: activeBooking.id,
    fieldAlias: activeBooking.fieldAlias || "",
    fieldName: field?.name || "",
    deviceId,
    code,
    value
  };
  addDeviceEventLog(detected);

  await sleep(3_000);
  const result = await sendDeviceCommands(deviceId, [{ code, value: true }]);
  const enforced = {
    action: "enforce_on",
    reason: "Lampu dinyalakan lagi setelah saklar fisik OFF",
    bookingId: activeBooking.id,
    fieldAlias: activeBooking.fieldAlias || "",
    fieldName: field?.name || "",
    deviceId,
    code,
    value,
    result
  };
  addDeviceEventLog(enforced);
  return enforced;
}

function normalizeDeviceStatusEvents(payload) {
  const items = Array.isArray(payload) ? payload : [payload];
  return items.flatMap((item) => normalizeDeviceStatusEventItem(item)).filter(Boolean);
}

function normalizeDeviceStatusEventItem(item) {
  if (!item || typeof item !== "object") return [];

  const data = parseEventData(item.data) || parseEventData(item.bizData) || item;
  const deviceId = pickString(data.deviceId, data.devId, data.device_id, data.dev_id, item.deviceId, item.devId, item.device_id);
  const statusItems = Array.isArray(data.status)
    ? data.status
    : Array.isArray(data.statuses)
      ? data.statuses
      : Array.isArray(data.result)
        ? data.result
        : null;

  if (statusItems) {
    return statusItems.map((status) => ({
      deviceId: pickString(status.deviceId, status.devId, status.device_id, deviceId),
      code: normalizeStatusCode(pickString(status.code, status.dpCode, status.dp_code, status.dpId, status.dp_id)),
      value: normalizeSwitchValue(status.value),
      now: data.now || data.eventTime || data.time || item.eventTime || item.time
    })).filter((event) => event.deviceId && event.code);
  }

  const direct = {
    deviceId,
    code: normalizeStatusCode(pickString(data.code, data.dpCode, data.dp_code, data.dpId, data.dp_id, item.code, item.dpCode, item.dp_code)),
    value: normalizeSwitchValue(data.value ?? item.value),
    now: data.now || data.eventTime || data.time || item.eventTime || item.time
  };

  return direct.deviceId && direct.code ? [direct] : [];
}

function parseEventData(value) {
  if (!value) return null;
  if (typeof value === "object") return value;
  if (typeof value !== "string") return null;

  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function pickString(...values) {
  const value = values.find((item) => item !== undefined && item !== null && String(item).trim());
  return value === undefined ? "" : String(value);
}

function normalizeStatusCode(code) {
  if (/^\d+$/.test(code)) return `switch_${code}`;
  return code;
}

function normalizeSwitchValue(value) {
  if (value === "false") return false;
  if (value === "true") return true;
  return value;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function addDeviceEventLog(event) {
  deviceEventLog.unshift({
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    ...event
  });
  deviceEventLog = deviceEventLog.slice(0, 30);
}

function publicMqStatus() {
  return {
    enabled: mqStatus.enabled,
    connected: mqStatus.connected,
    env: mqStatus.env,
    url: mqStatus.url.replace(/^wss:\/\/([^/:]+).*$/, "wss://$1/..."),
    connections: mqStatus.connections,
    lastMessageAt: mqStatus.lastMessageAt,
    lastError: mqStatus.lastError
  };
}

function publicMqttStatus() {
  return {
    enabled: mqttStatus.enabled,
    connected: mqttStatus.connected,
    brokerUrl: mqttStatus.brokerUrl.replace(/\/\/([^:@/]+):([^@/]+)@/, "//***:***@"),
    subscribeTopic: mqttStatus.subscribeTopic,
    lastMessageAt: mqttStatus.lastMessageAt,
    lastError: mqttStatus.lastError
  };
}

function publicWebMqttConfig() {
  return {
    enabled: true,
    brokerUrl: WEB_MQTT_BROKER_URL,
    username: WEB_MQTT_USERNAME,
    password: WEB_MQTT_PASSWORD,
    baseTopic: WEB_MQTT_BASE_TOPIC,
    channel: WEB_MQTT_CHANNEL,
    controlTopic: `${WEB_MQTT_BASE_TOPIC}/${WEB_MQTT_CHANNEL}/set`,
    statusTopic: `${WEB_MQTT_BASE_TOPIC}/${WEB_MQTT_CHANNEL}/get`,
    debugTopic: `${WEB_MQTT_BASE_TOPIC}/#`,
    controlTopicTemplate: `${WEB_MQTT_BASE_TOPIC}/{channel}/set`,
    statusTopicTemplate: `${WEB_MQTT_BASE_TOPIC}/{channel}/get`,
    clientIdPrefix: "web_iot_",
    clean: true,
    reconnectPeriod: 3_000,
    qos: 0,
    retain: false,
    payloadOn: "1",
    payloadOff: "0"
  };
}

async function getDeviceStatus(deviceId) {
  if (DEVICE_PROVIDER === "mqtt") {
    return getMqttDeviceStatus(deviceId);
  }

  const status = await tuyaRequest("GET", `/v1.0/iot-03/devices/${deviceId}/status`);
  return status.result || [];
}

async function getMqttDeviceStatus(deviceId) {
  const fields = await readLights();
  const codes = [...new Set(fields.filter((field) => field.id === deviceId).map((field) => field.code || SWITCH_CODE))];
  return codes
    .map((code) => mqttDeviceStatus.get(mqttStatusKey(deviceId, code)))
    .filter(Boolean)
    .map((status) => ({ code: status.code, value: status.value }));
}

function normalizeSchedule(body) {
  if (!body.deviceId || !body.time || !["on", "off"].includes(body.action)) {
    throw new Error("Jadwal perlu deviceId, time, dan action");
  }

  const days = Array.isArray(body.days) && body.days.length
    ? body.days.map(Number).filter((day) => day >= 0 && day <= 6)
    : [0, 1, 2, 3, 4, 5, 6];

  return {
    id: crypto.randomUUID(),
    deviceId: body.deviceId,
    name: body.name || "Jadwal Lampu",
    time: body.time,
    action: body.action,
    days,
    enabled: body.enabled !== false,
    code: body.code || SWITCH_CODE,
    fieldAlias: body.fieldAlias || ""
  };
}

function normalizeBooking(body) {
  if (!body.deviceId || !body.date || !body.startTime || !body.endTime) {
    throw new Error("Booking perlu lampu, tanggal, jam mulai, dan jam selesai");
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date)) {
    throw new Error("Format tanggal booking tidak valid");
  }

  if (!/^\d{2}:\d{2}$/.test(body.startTime) || !/^\d{2}:\d{2}$/.test(body.endTime)) {
    throw new Error("Format jam booking tidak valid");
  }

  const startMinute = timeToMinute(body.startTime);
  const endMinute = timeToMinute(body.endTime);
  const crossesMidnight = endMinute <= startMinute;

  return {
    id: crypto.randomUUID(),
    deviceId: body.deviceId,
    title: body.title || "Booking",
    date: body.date,
    startTime: body.startTime,
    endDate: crossesMidnight ? addDays(body.date, 1) : body.date,
    endTime: body.endTime,
    enabled: body.enabled !== false,
    code: body.code || SWITCH_CODE,
    fieldAlias: body.fieldAlias || "",
    startedAt: "",
    endedAt: "",
    createdAt: new Date().toISOString()
  };
}

function ensureNoBookingOverlap(bookings, nextBooking) {
  const nextStart = bookingStartMinute(nextBooking);
  const nextEnd = bookingEndMinute(nextBooking);
  const overlap = bookings.find((booking) => {
    if (!booking.enabled || booking.deviceId !== nextBooking.deviceId) return false;
    if ((booking.code || SWITCH_CODE) !== (nextBooking.code || SWITCH_CODE)) return false;
    const start = bookingStartMinute(booking);
    const end = bookingEndMinute(booking);
    return nextStart < end && start < nextEnd;
  });

  if (overlap) {
    throw new Error(`Booking bentrok dengan "${overlap.title}"`);
  }
}

async function serveStatic(res, pathname) {
  const safePath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(__dirname, "public", safePath));
  if (!filePath.startsWith(path.join(__dirname, "public"))) {
    sendText(res, 403, "Forbidden");
    return;
  }

  if (!existsSync(filePath)) {
    sendText(res, 404, "Not found");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8"
  };
  res.writeHead(200, { "Content-Type": types[ext] || "application/octet-stream" });
  res.end(await fs.readFile(filePath));
}

async function readLights() {
  const raw = await fs.readFile(TUYA_LIGHTS_FILE, "utf8").catch(() => "[]");
  const lights = JSON.parse(raw);
  const defaultDeviceId = process.env.TUYA_DEFAULT_DEVICE_ID;
  const hasOnlyPlaceholder = lights.length === 1 && lights[0]?.id === "contoh_device_id_lampu";

  if ((!lights.length || hasOnlyPlaceholder) && defaultDeviceId) {
    return [
      {
        id: defaultDeviceId,
        alias: process.env.TUYA_DEFAULT_FIELD_ALIAS || "default_field",
        venue: process.env.TUYA_DEFAULT_VENUE || "Default Venue",
        field: process.env.TUYA_DEFAULT_FIELD_NAME || "Default Field",
        name: process.env.TUYA_DEFAULT_DEVICE_NAME || "Lampu Tuya",
        room: process.env.TUYA_DEFAULT_ROOM || "Utama",
        code: SWITCH_CODE
      }
    ];
  }

  return lights;
}

async function findFieldByAlias(alias) {
  const fields = await readLights();
  const field = fields.find((item) => item.alias === alias);
  if (!field) {
    throw new Error(`Field alias tidak ditemukan: ${alias}`);
  }
  return field;
}

async function findFieldByDeviceAndCode(deviceId, code) {
  const fields = await readLights();
  return fields.find((item) => item.id === deviceId && (item.code || SWITCH_CODE) === code);
}

function publicField(field, status = []) {
  const code = field.code || SWITCH_CODE;
  const value = status.find((item) => item.code === code)?.value;
  return {
    alias: field.alias,
    venue: field.venue,
    field: field.field,
    name: field.name,
    code,
    online: status.length > 0,
    on: value === true
  };
}

function publicBooking(booking, field) {
  return {
    id: booking.id,
    fieldAlias: booking.fieldAlias || field?.alias || "",
    venue: field?.venue || "",
    field: field?.field || "",
    title: booking.title,
    date: booking.date,
    startTime: booking.startTime,
    endDate: booking.endDate,
    endTime: booking.endTime,
    enabled: booking.enabled,
    startedAt: booking.startedAt,
    endedAt: booking.endedAt
  };
}

function publicSchedule(schedule, field) {
  return {
    id: schedule.id,
    fieldAlias: schedule.fieldAlias || field?.alias || "",
    venue: field?.venue || "",
    field: field?.field || "",
    time: schedule.time,
    action: schedule.action,
    days: schedule.days,
    enabled: schedule.enabled
  };
}

async function readSchedules() {
  const raw = await fs.readFile(SCHEDULES_FILE, "utf8").catch(() => "[]");
  return JSON.parse(raw);
}

async function writeSchedules(schedules) {
  await fs.writeFile(SCHEDULES_FILE, JSON.stringify(schedules, null, 2));
}

async function readBookings() {
  const raw = await fs.readFile(BOOKINGS_FILE, "utf8").catch(() => "[]");
  return JSON.parse(raw);
}

async function writeBookings(bookings) {
  await fs.writeFile(BOOKINGS_FILE, JSON.stringify(bookings, null, 2));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function sendText(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

function redirect(res, location) {
  res.writeHead(302, { "Location": location });
  res.end();
}

function isAuthenticated(req) {
  const token = parseCookies(req.headers.cookie || "")[SESSION_COOKIE];
  if (!token) return false;

  const [expiresText, nonce, signature] = token.split(".");
  const expires = Number(expiresText);
  if (!expires || !nonce || !signature || Date.now() > expires) return false;

  const expected = signSession(`${expiresText}.${nonce}`);
  return safeEqual(signature, expected);
}

function setSessionCookie(res) {
  const expires = Date.now() + SESSION_TTL_MS;
  const nonce = crypto.randomBytes(16).toString("hex");
  const payload = `${expires}.${nonce}`;
  const token = `${payload}.${signSession(payload)}`;
  const cookie = [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  ].join("; ");
  res.setHeader("Set-Cookie", cookie);
}

function clearSessionCookie(res) {
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function signSession(payload) {
  return crypto.createHmac("sha256", APP_SESSION_SECRET).update(payload).digest("hex");
}

function parseCookies(header) {
  return Object.fromEntries(header.split(";").map((part) => {
    const [key, ...value] = part.trim().split("=");
    return [key, value.join("=")];
  }).filter(([key]) => key));
}

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  if (leftBuffer.length !== rightBuffer.length) return false;
  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function resolveAppPath(value) {
  return path.isAbsolute(value) ? value : path.join(__dirname, value);
}

function loadDotEnv(filePath) {
  if (!existsSync(filePath)) return;
  const raw = readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index === -1) continue;
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = value;
  }
}

function formatDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDays(dateText, amount) {
  const date = new Date(`${dateText}T00:00:00`);
  date.setDate(date.getDate() + amount);
  return formatDate(date);
}

function timeToMinute(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function dateToDayNumber(dateText) {
  const date = new Date(`${dateText}T00:00:00`);
  return Math.floor(date.getTime() / 86_400_000);
}

function bookingStartMinute(booking) {
  return dateToDayNumber(booking.date) * 1440 + timeToMinute(booking.startTime);
}

function bookingEndMinute(booking) {
  return dateToDayNumber(booking.endDate || booking.date) * 1440 + timeToMinute(booking.endTime);
}
