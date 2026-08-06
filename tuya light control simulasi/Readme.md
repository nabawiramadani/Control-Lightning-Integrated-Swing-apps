# OpenBeken MQTT Light Control

Folder ini berisi prototype/simulasi integrasi kontrol lampu via MQTT.

Catatan penting:

- Web lokal ini hanya untuk testing integrasi.
- Production nantinya dikontrol dari Swing Apps dan backend Swing.
- Backend Swing perlu publish/subscribe MQTT ke EMQX.
- Perangkat yang dipakai adalah OpenBeken switch.

Dokumentasi utama untuk team backend:

- [docs/BACKEND_SWING_OPENBEKEN_MQTT.md](docs/BACKEND_SWING_OPENBEKEN_MQTT.md)

Dokumentasi teknis tambahan:

- [docs/mqtt-flashed-switch.md](docs/mqtt-flashed-switch.md)

## Konfigurasi Saat Ini

```text
MQTT host: 18.140.238.97
MQTT port backend: 1883
MQTT WebSocket browser: 8083
Username: iotswitch
Base topic: obk53C95DD4
Relay 1: channel 1
Relay 2: channel 2
Backlight/indicator: channel 0
```

Topic relay:

```text
obk53C95DD4/1/set
obk53C95DD4/1/get
obk53C95DD4/2/set
obk53C95DD4/2/get
```

Payload:

```text
ON  = 1
OFF = 0
```
