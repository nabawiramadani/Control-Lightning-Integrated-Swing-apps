# Dokumentasi Backend

Backend aplikasi ini ada di `server.js`. Server memakai Node.js bawaan tanpa framework web tambahan, tetapi tetap perlu `npm install` untuk dependency Tuya Message Queue (`tuya-pulsar`).

## Ringkasan

Backend bertugas untuk:

- Menyajikan frontend dari folder `public/`.
- Melindungi dashboard dan API dengan login berbasis cookie session.
- Membaca konfigurasi Tuya dari `.env`.
- Membuat signature request Tuya Cloud.
- Mengambil status perangkat.
- Mengirim command ON/OFF dan brightness.
- Menyimpan jadwal harian di `data/schedules.json`.
- Menyimpan booking di `data/bookings.json`.
- Menjalankan scheduler lokal untuk start/end booking.
- Menerima event OFF dari Tuya/device event.
- Menyalakan lagi lampu jika event OFF terjadi saat booking masih aktif.

## Menjalankan Server

```powershell
npm install
npm start
```

Default URL:

```text
http://localhost:4177
```

Port bisa diubah lewat `.env`:

```env
PORT=4177
```

## Environment Variables

File `.env` berisi konfigurasi rahasia dan setting perangkat.

```env
PORT=4177
APP_PASSWORD=...
APP_SESSION_SECRET=...
TUYA_ENDPOINT=https://openapi-sg.iotbing.com
TUYA_CLIENT_ID=...
TUYA_CLIENT_SECRET=...
TUYA_MQ_ENABLED=true
TUYA_MQ_ENV=both
TUYA_MQ_URL=wss://mqe-sg.iotbing.com:8285/
TUYA_DEFAULT_DEVICE_ID=...
TUYA_SWITCH_CODE=switch_1
TUYA_BRIGHTNESS_CODE=bright_value_v2
TUYA_ENABLE_BRIGHTNESS=false
```

Keterangan:

| Variable | Fungsi |
|---|---|
| `PORT` | Port server lokal. |
| `APP_PASSWORD` | Password untuk login web. |
| `APP_SESSION_SECRET` | Secret untuk tanda tangan cookie session. |
| `TUYA_ENDPOINT` | Endpoint Tuya Cloud sesuai data center. |
| `TUYA_CLIENT_ID` | Access ID dari Tuya IoT Project. |
| `TUYA_CLIENT_SECRET` | Secret Tuya. Jangan dibagikan. |
| `TUYA_MQ_ENABLED` | `true` untuk mendengarkan event status dari Tuya Message Queue. |
| `TUYA_MQ_ENV` | `test`, `prod`, atau `both`. Lokal memakai `both` agar event test device dan production bisa diterima. |
| `TUYA_MQ_URL` | Endpoint websocket Message Queue. Untuk Singapore: `wss://mqe-sg.iotbing.com:8285/`. |
| `TUYA_DEFAULT_DEVICE_ID` | Device ID default jika `data/lights.json` masih placeholder. |
| `TUYA_SWITCH_CODE` | DP code untuk saklar. Untuk device ini memakai `switch_1`. |
| `TUYA_BRIGHTNESS_CODE` | DP code brightness, jika perangkat mendukung dimmer. |
| `TUYA_ENABLE_BRIGHTNESS` | `true` untuk menampilkan slider brightness, `false` untuk saklar relay biasa. |

## File Data

### `data/lights.json`

Daftar lampu/perangkat yang muncul di dashboard.

```json
[
  {
    "id": "device_id",
    "name": "Lampu Tuya",
    "room": "Utama"
  }
]
```

Jika file ini kosong atau masih berisi placeholder, backend akan memakai `TUYA_DEFAULT_DEVICE_ID`.

Untuk Bardi 2 gang yang dipakai sebagai 2 lapang, satu device ID bisa dibuat menjadi dua logical lamp:

```json
[
  {
    "id": "device_id_bardi",
    "name": "Lapang 1",
    "room": "Bardi 2 Gang",
    "code": "switch_1"
  },
  {
    "id": "device_id_bardi",
    "name": "Lapang 2",
    "room": "Bardi 2 Gang",
    "code": "switch_2"
  }
]
```

Booking bentrok dihitung berdasarkan `deviceId + code`, jadi Lapang 1 dan Lapang 2 bisa booking di jam yang sama.

### `data/schedules.json`

Menyimpan jadwal harian berulang.

```json
[
  {
    "id": "uuid",
    "deviceId": "device_id",
    "name": "Jadwal Lampu",
    "time": "18:00",
    "action": "on",
    "days": [1, 2, 3, 4, 5],
    "enabled": true,
    "code": "switch_1"
  }
]
```

Nilai `days` mengikuti format JavaScript:

| Angka | Hari |
|---|---|
| `0` | Minggu |
| `1` | Senin |
| `2` | Selasa |
| `3` | Rabu |
| `4` | Kamis |
| `5` | Jumat |
| `6` | Sabtu |

### `data/bookings.json`

Menyimpan jadwal booking sekali pakai.

```json
[
  {
    "id": "uuid",
    "deviceId": "device_id",
    "title": "Meeting",
    "date": "2026-06-30",
    "startTime": "13:00",
    "endDate": "2026-06-30",
    "endTime": "14:00",
    "enabled": true,
    "code": "switch_1",
    "startedAt": "",
    "endedAt": "",
    "createdAt": "2026-06-30T06:00:00.000Z"
  }
]
```

`startedAt` akan terisi setelah lampu berhasil ON. `endedAt` akan terisi setelah lampu berhasil OFF.

## Endpoint API

Semua endpoint mengembalikan JSON.

Endpoint kontrol lampu, jadwal, dan booking wajib login. Jika belum login, backend mengembalikan HTTP `401`.

### `GET /api/auth/status`

Mengecek status login.

Response:

```json
{
  "ok": true,
  "authenticated": true,
  "loginEnabled": true
}
```

### `POST /api/auth/login`

Login memakai password dari `APP_PASSWORD`.

Request:

```json
{
  "password": "password"
}
```

Jika berhasil, backend mengirim cookie `tuya_light_session`.

### `POST /api/auth/logout`

Menghapus cookie session.

### `GET /api/config`

Mengambil konfigurasi aman untuk frontend.

Response:

```json
{
  "ok": true,
  "configured": true,
  "endpoint": "https://openapi-sg.iotbing.com",
  "switchCode": "switch_1",
  "brightnessCode": "bright_value_v2",
  "supportsBrightness": false,
  "lights": []
}
```

`TUYA_CLIENT_SECRET` tidak pernah dikirim ke frontend.

### `GET /api/status`

Mengambil status semua perangkat dari Tuya Cloud.

Response:

```json
{
  "ok": true,
  "devices": [
    {
      "id": "device_id",
      "name": "Lampu Tuya",
      "room": "Utama",
      "online": true,
      "status": [
        { "code": "switch_1", "value": true },
        { "code": "switch_2", "value": false }
      ]
    }
  ]
}
```

### `POST /api/lights/:deviceId/toggle`

Menyalakan atau mematikan lampu.

Request:

```json
{
  "on": true
}
```

Backend akan mengirim command:

```json
{
  "commands": [
    { "code": "switch_1", "value": true }
  ]
}
```

### `POST /api/lights/:deviceId/brightness`

Mengubah brightness jika perangkat mendukung dimmer.

Request:

```json
{
  "value": 500
}
```

Nilai brightness dibatasi dari `10` sampai `1000`.

### `POST /api/lights/:deviceId/command`

Endpoint command manual untuk DP code custom.

Request:

```json
{
  "commands": [
    { "code": "switch_2", "value": true }
  ]
}
```

Atau:

```json
{
  "code": "switch_2",
  "value": true
}
```

### `GET /api/schedules`

Mengambil semua jadwal harian.

### `POST /api/schedules`

Membuat jadwal harian.

Request:

```json
{
  "deviceId": "device_id",
  "time": "18:00",
  "action": "on",
  "days": [1, 2, 3, 4, 5]
}
```

`action` hanya boleh `on` atau `off`.

### `DELETE /api/schedules/:id`

Menghapus jadwal harian.

### `GET /api/bookings`

Mengambil semua booking.

### `POST /api/bookings`

Membuat booking baru.

Request:

```json
{
  "title": "Meeting Ruang A",
  "deviceId": "device_id",
  "date": "2026-06-30",
  "startTime": "13:00",
  "endTime": "14:00"
}
```

Jika `endTime` lebih kecil atau sama dengan `startTime`, backend menganggap booking melewati tengah malam dan otomatis mengisi `endDate` ke hari berikutnya.

Backend juga menolak booking yang bentrok dengan booking aktif lain pada device yang sama.

### `DELETE /api/bookings/:id`

Menghapus booking.

## Cara Kerja Scheduler

Scheduler berjalan dengan:

```js
setInterval(runAutomation, 5_000);
```

Setiap 5 detik server mengecek waktu saat ini, tetapi transisi jadwal harian dan start/end booking hanya diproses sekali per menit.

Interval ini tidak dipakai untuk polling status lampu ke Tuya. Status manual OFF diproses lewat endpoint event.

Untuk mencegah command start/end dikirim berkali-kali dalam menit yang sama, backend menyimpan:

- `lastAutomationMinute`

### Jadwal Harian

Jika waktu sekarang sama dengan `schedule.time` dan hari sekarang ada di `schedule.days`, backend mengirim:

```json
{ "code": "switch_1", "value": true }
```

atau:

```json
{ "code": "switch_1", "value": false }
```

sesuai nilai `action`.

### Booking

Untuk booking:

- Pada `date + startTime`, lampu ON.
- Pada `endDate + endTime`, lampu OFF.
- Jika command ON berhasil, `startedAt` diisi.
- Jika command OFF berhasil, `endedAt` diisi.
- Selama booking aktif, jika server menerima event OFF dari Tuya/device event, server otomatis mengirim ON lagi.

Dengan cara ini, booking yang sudah dieksekusi tidak akan mengulang transisi start/end, tetapi lampu tetap bisa dijaga ON tanpa polling status terus-menerus.

### Event Status Device

Endpoint prototype:

```http
POST /api/device-events/status
Content-Type: application/json
x-event-secret: isi_TUYA_EVENT_SECRET
```

Body:

```json
{
  "deviceId": "tuya_device_id",
  "code": "switch_1",
  "value": false
}
```

Endpoint juga menerima variasi payload event Tuya yang umum, misalnya:

```json
{
  "devId": "tuya_device_id",
  "status": [
    { "code": "switch_1", "value": false }
  ]
}
```

Atau payload yang membungkus data sebagai string JSON:

```json
{
  "bizData": "{\"devId\":\"tuya_device_id\",\"status\":[{\"code\":\"switch_1\",\"value\":false}]}"
}
```

Jika `value` adalah `false`, backend akan:

1. Resolve `deviceId + code` ke lapang.
2. Cek apakah lapang sedang dalam masa booking.
3. Jika booking masih aktif, kirim command ON ke Tuya.
4. Jika tidak ada booking aktif, biarkan OFF.

## Tuya Cloud Signing

Backend membuat signature Tuya dengan HMAC-SHA256.

Alur request:

1. Ambil access token dari `/v1.0/token?grant_type=1`.
2. Simpan token sementara di memory sampai mendekati expired.
3. Buat hash body request memakai SHA256.
4. Buat `stringToSign`.
5. Buat signature memakai `TUYA_CLIENT_SECRET`.
6. Kirim request ke Tuya dengan header:

```text
client_id
access_token
sign
t
sign_method
Content-Type
```

## Catatan Keamanan

- Jangan commit `.env`.
- Jangan taruh `TUYA_CLIENT_SECRET` di frontend.
- Semua request Tuya Cloud harus lewat backend.
- Ganti `APP_PASSWORD` sebelum publish.
- Pakai `APP_SESSION_SECRET` panjang dan acak di server production.
- Jika aplikasi dipasang di server publik, tambahkan login/session sebelum dipakai banyak user.

## Troubleshooting

### Saklar tidak berubah

Cek DP code di `/api/status`. Untuk device ini status menunjukkan:

```json
{ "code": "switch_1", "value": true }
```

Maka `.env` harus memakai:

```env
TUYA_SWITCH_CODE=switch_1
```

### Device punya dua channel

Status menunjukkan `switch_1` dan `switch_2`. Saat ini UI utama memakai `switch_1`. Untuk mengontrol channel 2, kirim command manual ke:

```text
POST /api/lights/:deviceId/command
```

dengan body:

```json
{
  "code": "switch_2",
  "value": true
}
```

### Booking tidak jalan

Pastikan:

- Server Node masih hidup.
- Jam komputer benar.
- Tanggal memakai format `YYYY-MM-DD`.
- Jam memakai format `HH:mm`.
- Booking belum punya `startedAt` atau `endedAt`.
