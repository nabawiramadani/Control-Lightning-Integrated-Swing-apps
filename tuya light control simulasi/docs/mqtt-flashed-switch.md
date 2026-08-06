# Integrasi Saklar Flash via MQTT

Dokumen ini untuk integrasi OpenBeken via MQTT. Backend Swing mengirim command ON/OFF ke broker MQTT, lalu saklar yang sudah di-flash subscribe ke topic command. Ketika saklar fisik ditekan, firmware publish status terbaru ke topic status.

## Cara Kerja

1. Swing Apps membuat booking lapang.
2. Backend menyimpan booking dengan `fieldAlias`, `deviceId`, dan `code`.
3. Saat jam booking mulai, backend publish MQTT command ON.
4. Saklar menerima command dan menyalakan gang sesuai `code`.
5. Jika saklar fisik dimatikan saat booking masih aktif, firmware publish status OFF.
6. Backend menerima status OFF, cek booking aktif, lalu publish ON lagi setelah 3 detik.
7. Saat booking selesai, backend publish command OFF.

## Konfigurasi `.env`

```env
DEVICE_PROVIDER=mqtt
MQTT_BROKER_URL=mqtt://broker-host:1883
MQTT_USERNAME=
MQTT_PASSWORD=
MQTT_CLIENT_ID=swing-light-backend-prod

MQTT_COMMAND_TOPIC_TEMPLATE=swing/{deviceId}/{code}/set
MQTT_STATUS_TOPIC_TEMPLATE=swing/{deviceId}/{code}/state
MQTT_STATUS_SUBSCRIBE_TOPIC=swing/+/+/state

MQTT_PAYLOAD_ON=ON
MQTT_PAYLOAD_OFF=OFF
MQTT_JSON_PAYLOAD=false
```

## Mapping Lapang

`data/lights.json` tetap menjadi sumber mapping lapang. Untuk MQTT, `id` boleh dibuat mudah dibaca.

Contoh 1 saklar 3 gang untuk 3 lapang:

```json
[
  {
    "id": "albatros_switch_a",
    "alias": "albatros_lapang_1",
    "venue": "Albatros",
    "field": "Lapang 1",
    "name": "Albatros - Lapang 1",
    "code": "switch_1"
  },
  {
    "id": "albatros_switch_a",
    "alias": "albatros_lapang_2",
    "venue": "Albatros",
    "field": "Lapang 2",
    "name": "Albatros - Lapang 2",
    "code": "switch_2"
  },
  {
    "id": "albatros_switch_a",
    "alias": "albatros_lapang_3",
    "venue": "Albatros",
    "field": "Lapang 3",
    "name": "Albatros - Lapang 3",
    "code": "switch_3"
  }
]
```

## Topic yang Harus Dipakai Firmware

Dengan konfigurasi default:

- Command ON/OFF dari backend ke saklar:
  - `swing/albatros_switch_a/switch_1/set`
  - payload `ON` atau `OFF`

- Status dari saklar ke backend:
  - `swing/albatros_switch_a/switch_1/state`
  - payload `ON` atau `OFF`

Untuk gang lain, ganti `switch_1` menjadi `switch_2` atau `switch_3`.

## Payload JSON Opsional

Kalau firmware lebih mudah pakai JSON, set:

```env
MQTT_JSON_PAYLOAD=true
```

Command dari backend:

```json
{"deviceId":"albatros_switch_a","code":"switch_1","value":true}
```

Status dari firmware juga bisa JSON:

```json
{"deviceId":"albatros_switch_a","code":"switch_1","value":false}
```

## Dependency

Backend membutuhkan package:

```bash
npm install
```

Package yang dipakai:

- `mqtt`

## Catatan Penting

- MQTT tidak perlu polling 5 detik untuk deteksi saklar fisik. Deteksi OFF datang dari publish status firmware.
- Interval 5 detik di server tetap ada untuk cek transisi jadwal booking, bukan untuk query status perangkat.
- Broker MQTT harus bisa diakses oleh server backend AWS dan perangkat saklar.
- Untuk production, gunakan username/password broker dan port TLS jika broker mendukung.
