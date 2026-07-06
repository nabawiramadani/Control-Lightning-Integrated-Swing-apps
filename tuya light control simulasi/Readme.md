# Tuya Light Control Simulasi

Prototype web untuk simulasi integrasi booking lapang Swing Apps dengan Tuya Cloud/Bardi smart switch.

Prototype ini bukan aplikasi final untuk user. Fungsi utamanya adalah membuktikan flow backend:

1. Booking lapang aktif.
2. Lampu lapang ON otomatis saat booking mulai.
3. Jika saklar fisik dimatikan saat booking masih berjalan, Tuya mengirim event ke backend.
4. Backend cek booking aktif.
5. Backend menyalakan lampu lagi dalam sekitar 3 detik.
6. Lampu OFF otomatis saat booking selesai.

## Status Implementasi Saat Ini

- Web lokal berjalan di `http://localhost:4177`.
- Backend memakai Node.js native di `server.js`.
- Kontrol lampu memakai Tuya OpenAPI.
- Deteksi saklar fisik memakai Tuya Message Queue, bukan polling 5 detik.
- Untuk project `Swing IoT`, Tuya Message Service sudah diset:
  - Data Center: Singapore.
  - Message Service Type: Message Queue.
  - Encryption: AES-GCM.
  - Test Environment rule: `statusReport`.
  - Test Environment rules: enabled.
  - Test device: BARDI Wall Switch EU 2 Gang.

## Struktur Folder

| Path | Fungsi |
| --- | --- |
| `server.js` | Backend Node.js, API lokal, Tuya OpenAPI, scheduler booking, Tuya MQ consumer. |
| `public/` | Frontend simulasi web. |
| `data/bookings.json` | Data booking lokal, tidak untuk production. |
| `data/schedules.json` | Jadwal manual lokal, tidak untuk production utama. |
| `data/lights.json` | Mapping lapang ke Tuya device/code lokal, tidak di-commit. |
| `.env.example` | Template konfigurasi tanpa secret. |
| `BACKEND.md` | Detail endpoint backend prototype. |
| `ALBATROS_API.md` | Dokumentasi mapping dan kontrak integrasi lapang Albatros. |
| `docs/scalable-lapang-flow.png` | Diagram alur integrasi scalable. |

## Cara Menjalankan Lokal

Masuk ke folder ini:

```powershell
cd "tuya light control simulasi"
```

Install dependency:

```powershell
npm install
```

Salin env:

```powershell
copy .env.example .env
```

Isi `.env` memakai credential project Tuya:

```env
PORT=4177
APP_PASSWORD=isi_password_web_lokal
APP_SESSION_SECRET=random_string_panjang

TUYA_ENDPOINT=https://openapi-sg.iotbing.com
TUYA_CLIENT_ID=access_id_tuya
TUYA_CLIENT_SECRET=access_secret_tuya

TUYA_MQ_ENABLED=true
TUYA_MQ_ENV=both
TUYA_MQ_URL=wss://mqe-sg.iotbing.com:8285/

TUYA_LIGHTS_FILE=./data/lights.json
TUYA_SWITCH_CODE=switch_1
TUYA_BRIGHTNESS_CODE=bright_value_v2
TUYA_ENABLE_BRIGHTNESS=false
```

Jalankan server:

```powershell
npm start
```

Buka:

```text
http://localhost:4177
```

## Mapping Lapang

Swing Apps/Flutter tidak perlu tahu Tuya device ID asli. Flutter cukup kirim identitas bisnis:

```json
{
  "venueCode": "albatros",
  "fieldCode": "lapang_1",
  "startAt": "2026-07-06T19:00:00+07:00",
  "endAt": "2026-07-06T20:00:00+07:00",
  "bookingId": "swing_booking_123"
}
```

Backend menyimpan mapping internal:

```json
[
  {
    "alias": "albatros_lapang_1",
    "venue": "Albatros",
    "field": "Lapang 1",
    "name": "Albatros - Lapang 1",
    "id": "tuya_device_id_asli",
    "code": "switch_1"
  },
  {
    "alias": "albatros_lapang_2",
    "venue": "Albatros",
    "field": "Lapang 2",
    "name": "Albatros - Lapang 2",
    "id": "tuya_device_id_asli_yang_sama",
    "code": "switch_2"
  }
]
```

Untuk Bardi 2 Gang:

```text
Lapang 1 -> switch_1
Lapang 2 -> switch_2
```

Kalau satu venue punya 6 lapang, biasanya perlu 3 device Bardi 2 Gang.

## Flow Booking

```text
Swing Apps
  -> Backend AWS
  -> Simpan booking
  -> Saat startAt: kirim ON ke Tuya
  -> Tuya Cloud
  -> Bardi switch
  -> Lampu lapang ON
```

Saat booking selesai:

```text
Backend AWS
  -> Saat endAt: kirim OFF ke Tuya
  -> Lampu lapang OFF
```

## Flow Saklar Fisik Dimatikan Saat Booking Aktif

Ini flow penting yang sudah berhasil dites:

```text
User mematikan saklar fisik Bardi
  -> Tuya mengirim statusReport OFF ke Message Queue
  -> Backend menerima event
  -> Backend cek apakah lapang masih dalam booking aktif
  -> Jika masih aktif, backend tunggu sekitar 3 detik
  -> Backend kirim command ON ke Tuya
  -> Lampu nyala lagi
```

Backend tidak melakukan polling status Tuya tiap 5 detik. Backend hanya mendengarkan event dari Tuya Message Queue.

## Konfigurasi Tuya Message Service

Di Tuya Developer Platform:

1. Buka project `Swing IoT`.
2. Masuk ke `Message Service`.
3. Pastikan `Message Service` enabled.
4. Pilih:
   - Type: `Message Queue`
   - Encryption: `AES-GCM`
5. Pada `Messaging Rules`, pilih environment yang dipakai.
6. Untuk test device:
   - Pilih `Test Environment`.
   - Tambahkan Bardi device ke `Message Test`.
   - Enable `Test Channel`.
   - Buat rule `statusReport (Status Report)`.
   - Release rule.
   - Enable rules sampai muncul pesan rules `in effect`.

Catatan penting:

- Kalau device dimasukkan ke `Test Device`, pesan device dikirim ke `event-test`, bukan production.
- Kalau Test Environment rule disabled, backend tidak akan menerima event saklar fisik.
- Karena itu `.env` lokal memakai `TUYA_MQ_ENV=both` agar backend mendengarkan `test` dan `prod`.

## Pemakaian Limit Tuya

Flow ini hemat limit karena tidak polling.

Estimasi message:

```text
1x saklar fisik OFF saat booking aktif
  -> 1 message OFF dari Tuya
  -> backend ON lagi
  -> kemungkinan 1 message ON dari Tuya
  -> total sekitar 2 message
```

Jika ada 100 kejadian manual OFF per bulan, kira-kira hanya sekitar 200 message.

Yang boros adalah polling 5 detik:

```text
1 device: 17.280 request/hari
1 device: 518.400 request/bulan
```

Karena itu production sebaiknya tetap event-driven memakai Message Queue.

## Kebutuhan Team Backend

Team backend production perlu menyiapkan:

- Database table untuk `venues`, `fields`, `field_light_mappings`, dan `bookings`.
- Mapping internal `venueCode + fieldCode -> tuyaDeviceId + switchCode`.
- Scheduler/worker untuk ON saat booking mulai dan OFF saat booking selesai.
- Tuya OpenAPI client untuk command ON/OFF.
- Tuya Message Queue consumer untuk menerima `statusReport`.
- Guard logic: jika event OFF masuk saat booking aktif, kirim ON lagi.
- Secret management di AWS Secrets Manager atau Parameter Store.
- Logging dan alert untuk gagal command ke Tuya.

## Production di AWS

Prototype lokal ini bisa dijadikan acuan, tetapi production sebaiknya dipisah:

```text
Flutter / Swing Apps
  -> Swing Backend API
  -> Booking DB
  -> Booking Scheduler Worker
  -> Tuya OpenAPI
  -> Tuya Message Queue Consumer
```

Rekomendasi AWS:

- API/backend: ECS, EC2, atau Elastic Beanstalk.
- Worker scheduler: ECS service/worker, EventBridge Scheduler, atau cron worker.
- Queue internal opsional: SQS.
- Secret: AWS Secrets Manager.
- Logs: CloudWatch.

## Keamanan

- Jangan commit `.env`.
- Jangan commit Access Secret Tuya.
- Jangan expose Tuya device ID ke Flutter jika tidak perlu.
- Jangan taruh secret di README, screenshot, atau chat.
- Rotate Tuya Access Secret jika pernah bocor.

## File yang Tidak Perlu Dibawa ke Production

File data lokal berikut hanya untuk simulasi:

```text
data/bookings.json
data/schedules.json
data/lights.json
```

Untuk production, data tersebut harus masuk database backend.
