# Dokumentasi Backend Swing - OpenBeken MQTT

Dokumen ini untuk team backend Swing. Web lokal di folder ini hanya simulasi integrasi. Implementasi production nantinya dikontrol langsung dari Swing Apps dan backend Swing.

## Tujuan

Backend Swing perlu mengontrol lampu lapang berdasarkan jadwal booking:

- Saat booking mulai, lampu lapang ON.
- Saat booking selesai, lampu lapang OFF.
- Jika saklar fisik dimatikan saat booking masih aktif, lampu harus ON lagi otomatis.
- Tidak perlu polling status lampu setiap 5 detik. Deteksi manual OFF memakai event/status MQTT dari perangkat.

## Komponen

- Swing Apps Flutter: user membuat booking lapang.
- Backend Swing: menyimpan booking, mapping lapang, dan publish/subscribe MQTT.
- EMQX Broker: penghubung backend dengan perangkat.
- OpenBeken Switch: saklar fisik yang sudah di-flash dan publish/subscribe MQTT.

## Konfigurasi MQTT

Gunakan MQTT TCP untuk backend server:

```env
MQTT_HOST=18.140.238.97
MQTT_PORT=1883
MQTT_USERNAME=isi_username_mqtt
MQTT_PASSWORD=isi_password_mqtt
MQTT_CLIENT_ID=swing-backend-prod
MQTT_CLEAN=true
MQTT_RECONNECT_PERIOD_MS=3000
MQTT_QOS=0
MQTT_RETAIN=false
```

Jika suatu saat dashboard web HTTPS perlu connect langsung dari browser, gunakan WebSocket TLS:

```env
WEB_MQTT_URL=wss://domain-emqx:8084/mqtt
```

Untuk backend production, lebih disarankan backend yang publish MQTT, bukan Flutter langsung publish ke broker.

## Perangkat Saat Ini

Device/Base topic:

```text
obk53C95DD4
```

Channel:

```text
0 = backlight / indikator, jangan dipakai untuk lampu lapang
1 = relay 1
2 = relay 2
```

Payload:

```text
ON  = "1"
OFF = "0"
```

Retain:

```text
false
```

QoS:

```text
0
```

## Topic

Relay 1:

```text
Command ON/OFF: obk53C95DD4/1/set
Status relay:   obk53C95DD4/1/get
```

Relay 2:

```text
Command ON/OFF: obk53C95DD4/2/set
Status relay:   obk53C95DD4/2/get
```

Debug subscribe:

```text
obk53C95DD4/#
```

## Mapping Lapang

Backend perlu menyimpan mapping lapang ke device MQTT.

Contoh table:

| Venue | Lapang | Device ID/Base Topic | Channel | Command Topic | Status Topic |
| --- | --- | --- | --- | --- | --- |
| Albatros | Lapang 1 | `obk53C95DD4` | `1` | `obk53C95DD4/1/set` | `obk53C95DD4/1/get` |
| Albatros | Lapang 2 | `obk53C95DD4` | `2` | `obk53C95DD4/2/set` | `obk53C95DD4/2/get` |

Contoh JSON:

```json
[
  {
    "venueCode": "albatros",
    "fieldCode": "lapang_1",
    "fieldName": "Lapang 1",
    "mqttBaseTopic": "obk53C95DD4",
    "mqttChannel": "1"
  },
  {
    "venueCode": "albatros",
    "fieldCode": "lapang_2",
    "fieldName": "Lapang 2",
    "mqttBaseTopic": "obk53C95DD4",
    "mqttChannel": "2"
  }
]
```

Untuk scale 100 lapang, jangan hardcode topic di code. Simpan mapping di database.

## Flow Booking

### Booking Dibuat

1. Swing Apps membuat booking lapang.
2. Backend menyimpan:
   - `bookingId`
   - `venueCode`
   - `fieldCode`
   - `startAt`
   - `endAt`
   - `status`
3. Backend tidak perlu langsung menyalakan lampu sebelum `startAt`.

### Booking Mulai

Saat waktu server mencapai `startAt`:

1. Backend cari mapping lapang.
2. Backend publish payload `"1"` ke command topic.
3. Backend tandai booking `startedAt`.

Contoh:

```text
topic: obk53C95DD4/1/set
payload: 1
```

### Booking Selesai

Saat waktu server mencapai `endAt`:

1. Backend publish payload `"0"` ke command topic.
2. Backend tandai booking `endedAt`.

Contoh:

```text
topic: obk53C95DD4/1/set
payload: 0
```

## Rule Jika Saklar Fisik Dimatikan

Backend harus subscribe status topic:

```text
obk53C95DD4/#
```

Saat message masuk:

```text
topic: obk53C95DD4/1/get
payload: 0
```

Backend melakukan:

1. Parse base topic `obk53C95DD4`.
2. Parse channel `1`.
3. Cari lapang berdasarkan mapping.
4. Cek apakah ada booking aktif untuk lapang tersebut:
   - `startAt <= now < endAt`
   - status belum selesai/cancelled
5. Jika tidak ada booking aktif, biarkan OFF.
6. Jika ada booking aktif, tunggu 3 detik lalu publish ON lagi:

```text
topic: obk53C95DD4/1/set
payload: 1
```

Catat event audit:

```json
{
  "type": "physical_switch_off_during_booking",
  "bookingId": "booking_123",
  "venueCode": "albatros",
  "fieldCode": "lapang_1",
  "mqttBaseTopic": "obk53C95DD4",
  "mqttChannel": "1",
  "receivedPayload": "0",
  "action": "reenforced_on"
}
```

## Pseudocode

```js
mqtt.subscribe("obk53C95DD4/#", { qos: 0 });

mqtt.on("message", async (topic, payloadBuffer) => {
  const payload = payloadBuffer.toString();
  const match = topic.match(/^(.+)\/(\d+)\/get$/);
  if (!match) return;

  const mqttBaseTopic = match[1];
  const mqttChannel = match[2];
  const isOff = payload === "0";
  if (!isOff) return;

  const field = await findFieldByMqtt(mqttBaseTopic, mqttChannel);
  if (!field) return;

  const activeBooking = await findActiveBooking(field.id, new Date());
  if (!activeBooking) return;

  setTimeout(() => {
    mqtt.publish(`${mqttBaseTopic}/${mqttChannel}/set`, "1", {
      qos: 0,
      retain: false
    });
  }, 3000);
});
```

## Contoh Helper Publish

```js
function relayCommandTopic(field) {
  return `${field.mqttBaseTopic}/${field.mqttChannel}/set`;
}

function relayStatusTopic(field) {
  return `${field.mqttBaseTopic}/${field.mqttChannel}/get`;
}

async function setFieldLight(field, on) {
  mqtt.publish(relayCommandTopic(field), on ? "1" : "0", {
    qos: 0,
    retain: false
  });
}
```

## Endpoint Internal yang Disarankan

Backend Swing boleh menyediakan endpoint internal seperti ini:

### Manual Control

```http
POST /internal/fields/{fieldCode}/light
Content-Type: application/json

{
  "on": true
}
```

Backend publish:

```text
{mqttBaseTopic}/{mqttChannel}/set = 1
```

### Booking Webhook/Internal Event

```http
POST /internal/bookings/{bookingId}/start-light
POST /internal/bookings/{bookingId}/stop-light
```

Atau cukup pakai scheduler/queue internal berdasarkan `startAt` dan `endAt`.

## Scheduler

Backend bisa memakai salah satu:

- Queue delay/job scheduler, direkomendasikan untuk production.
- Cron tiap 1 menit untuk cek booking mulai/selesai.
- Event dari payment/booking service jika booking langsung aktif.

Catatan: scheduler booking berbeda dengan polling status lampu. Scheduler boleh jalan periodik untuk transisi booking, tetapi jangan query status perangkat setiap 5 detik.

## Hal yang Perlu Diperhatikan

- Timezone server harus konsisten. Untuk Indonesia gunakan `Asia/Jakarta` atau simpan semua waktu dalam UTC lalu convert di boundary.
- Gunakan idempotency: jangan publish ON berkali-kali untuk booking yang sama jika sudah `startedAt`.
- Jika backend restart, saat boot perlu scan booking aktif dan pastikan lampu aktif.
- Jika MQTT disconnect, backend harus reconnect otomatis.
- Log semua publish dan message masuk minimal untuk debugging awal.
- Jangan gunakan channel `0` untuk lampu lapang karena channel itu backlight/indikator.

## Checklist Backend

- [ ] Install library MQTT, contoh Node.js: `mqtt`.
- [ ] Connect ke `mqtt://18.140.238.97:1883`.
- [ ] Auth memakai username/password MQTT dari environment backend.
- [ ] Subscribe `obk53C95DD4/#`.
- [ ] Mapping lapang ke `mqttBaseTopic` dan `mqttChannel`.
- [ ] Publish ON saat booking mulai.
- [ ] Publish OFF saat booking selesai.
- [ ] Handle status OFF dari `/get`.
- [ ] Jika OFF saat booking aktif, publish ON lagi setelah 3 detik.
- [ ] Simpan log/audit event.
