# Integrasi EMQX ke Swing Apps

Kontrol lampu venue menggunakan OpenBeken 2-gang dan 3-gang.

| Versi   | 0.1 - POC integration contract                                    |
|---------|-------------------------------------------------------------------|
| Tanggal | 6 Agustus 2026                                                    |
| Lingkup | Swing Apps, Swing Backend, EMQX, dan perangkat OpenBeken          |
| Status  | Draft implementasi; mapping perangkat/gang perlu verifikasi fisik |

# 1. Ringkasan

Dokumen ini menjadi kontrak teknis awal agar Swing Apps dapat mengontrol
dua perangkat OpenBeken melalui EMQX. Aplikasi tidak terhubung langsung
ke broker. Semua perintah melewati Swing Backend agar autentikasi
pengguna, validasi booking, penjadwalan, retry, audit log, dan
sinkronisasi status tetap terpusat.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>Keputusan desain utama<br />
Swing Apps -&gt; HTTPS/WebSocket -&gt; Swing Backend -&gt; MQTT -&gt;
EMQX -&gt; OpenBeken. Backend menerjemahkan courtId menjadi device topic
dan channel relay. Gang/channel MQTT tidak diekspos ke aplikasi
pengguna.</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

- Perangkat aktif saat ini: 2 client MQTT, terdiri dari satu unit 2-gang
  dan satu unit 3-gang.

- Channel 0 diasumsikan sebagai backlight lokal dan tidak dikontrol
  Swing Apps; relay lampu menggunakan channel 1 sampai N.

- Perintah MQTT menggunakan payload 1/0 dengan QoS 1 dan retain false.

- Status aktual wajib dibaca kembali dari topic state; publish sukses
  belum berarti relay benar-benar berubah.

- Saat Swing Backend terkoneksi, jumlah client di EMQX akan bertambah
  satu. MQTTX yang sedang terbuka juga dihitung sebagai satu client.

# 2. Kondisi Sistem Saat Ini

Berdasarkan tampilan EMQX pada 6 Agustus 2026, kedua perangkat terhubung
menggunakan username iotswitch dan memiliki keepalive 100 detik.

| Client ID   | Username  | Status    | IP publik:port   | Keepalive | Connected at        |
|-------------|-----------|-----------|------------------|-----------|---------------------|
| obk53C95DD4 | iotswitch | Connected | 36.75.2.11:1098  | 100 s     | 2026-08-06 14:13:45 |
| obk2D4378A7 | iotswitch | Connected | 36.75.2.11:62643 | 100 s     | 2026-08-06 14:12:56 |

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>Belum diketahui dari screenshot<br />
Client ID mana yang merupakan unit 2-gang dan mana yang 3-gang. Lakukan
tes ON satu channel pada satu waktu, lalu catat mapping final pada
Device Registry sebelum backend diaktifkan.</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

# 3. Arsitektur Integrasi

Alur utama:

1.  Swing Apps mengirim permintaan ON/OFF berdasarkan courtId dan
    bookingId ke Swing Backend.

2.  Backend memvalidasi booking, mengambil mapping perangkat dari
    database, lalu menentukan device topic dan channel relay.

3.  Backend mem-publish command ke EMQX.

4.  OpenBeken menerima command dan mengubah relay.

5.  OpenBeken mem-publish state aktual. Backend menyimpan reported state
    dan meneruskan pembaruan ke Swing Apps melalui WebSocket atau
    polling API.

## 3.1 Tanggung Jawab Komponen

| Komponen      | Tanggung jawab                                                                                                   |
|---------------|------------------------------------------------------------------------------------------------------------------|
| Swing Apps    | Menampilkan kontrol dan status; mengirim courtId, action, bookingId, requestId. Tidak menyimpan password MQTT.   |
| Swing Backend | Validasi booking, scheduler, registry device, MQTT client, retry/ack, manual-intent logic, audit log, WebSocket. |
| EMQX          | Broker pesan, autentikasi client, otorisasi topic, session, monitoring koneksi.                                  |
| OpenBeken     | Menerima command per channel, mengendalikan relay, menerima input touch lokal, dan melaporkan state.             |

# 4. Standar Identitas Perangkat

Pisahkan tiga identitas berikut agar implementasi tidak bergantung pada
nama bawaan firmware:

| Field        | Contoh      | Fungsi                                                                                                                                 |
|--------------|-------------|----------------------------------------------------------------------------------------------------------------------------------------|
| deviceId     | SW-POC-001  | ID internal Swing; stabil walaupun MQTT topic berubah.                                                                                 |
| mqttClientId | obk53C95DD4 | Identitas koneksi yang terlihat di EMQX. Harus unik.                                                                                   |
| mqttTopic    | obk53C95DD4 | Short Name/topic root OpenBeken. Saat ini diperkirakan sama dengan Client ID, tetapi wajib diverifikasi di konfigurasi MQTT perangkat. |

## 4.1 Device Registry POC

| deviceId   | mqttClientId | mqttTopic   | gangCount | Channel relay       | Status mapping   |
|------------|--------------|-------------|-----------|---------------------|------------------|
| SW-POC-001 | obk53C95DD4  | obk53C95DD4 | 2 atau 3  | 1..N; ch0 backlight | Verifikasi fisik |
| SW-POC-002 | obk2D4378A7  | obk2D4378A7 | 2 atau 3  | 1..N; ch0 backlight | Verifikasi fisik |

Skema tabel database yang disarankan:

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>iot_devices<br />
- id (deviceId)<br />
- mqtt_client_id<br />
- mqtt_topic<br />
- gang_count<br />
- venue_id<br />
- firmware = "openbeken"<br />
- is_active<br />
- last_seen_at<br />
- created_at / updated_at<br />
<br />
iot_device_channels<br />
- device_id<br />
- channel_no<br />
- court_id<br />
- function = "court_light" | "backlight" | "unused"<br />
- is_active</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

# 5. Kontrak MQTT

Untuk integrasi backend, gunakan pola native channel OpenBeken karena
mapping relay lebih eksplisit. OpenBeken juga mendukung pola
Tasmota-compatible, tetapi sebaiknya hanya dipakai untuk tes atau
kompatibilitas lama.

## 5.1 Pola Topic yang Direkomendasikan

| Tujuan            | Topic                         | Payload                    | QoS      | Retain        |
|-------------------|-------------------------------|----------------------------|----------|---------------|
| Set relay         | \<mqttTopic\>/\<channel\>/set | 1 = ON, 0 = OFF            | 1        | false         |
| State relay       | \<mqttTopic\>/\<channel\>/get | 1 = ON, 0 = OFF            | 1 atau 0 | sesuai device |
| Subscribe backend | \<mqttTopic\>/+/get           | Semua state channel device | 1        | \-            |

Contoh untuk relay channel 1:

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>Topic command : obk53C95DD4/1/set<br />
Payload : 1<br />
<br />
Topic state : obk53C95DD4/1/get<br />
Payload : 1</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>Catatan channel<br />
OpenBeken dapat menggunakan penomoran channel mulai dari 0 atau 1,
tergantung konfigurasi. Pada konfigurasi perangkat saat ini, channel 0
digunakan sebagai backlight dan relay lapangan diasumsikan channel 1, 2,
dan 3. Verifikasi dengan test publish sebelum produksi.</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## 5.2 Pola Tasmota-compatible untuk Tes

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>cmnd/&lt;OBK_DEVICE&gt;/POWER payload: ON | OFF | 1 | 0<br />
cmnd/&lt;OBK_DEVICE&gt;/POWER1 payload: ON | OFF | 1 | 0</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

Pola ini tersedia di OpenBeken, tetapi mapping relay pertama/kedua harus
diuji pada firmware dan konfigurasi yang dipakai. Kontrak produksi tetap
disarankan memakai \<device\>/\<channel\>/set agar tidak ambigu.

## 5.3 Aturan Publish dan Acknowledgement

- Command selalu retain false. Command ON yang retained berisiko
  dijalankan kembali setelah perangkat reconnect.

- Backend menandai command sebagai SENT setelah publish callback
  berhasil, bukan sebagai SUCCESS.

- SUCCESS hanya setelah state topic mengirim nilai yang sama dengan
  desired state.

- Timeout acknowledgement: 5 detik. Retry maksimal 2 kali dengan jeda 2
  detik.

- Setelah retry gagal, status menjadi FAILED/OFFLINE dan aplikasi
  menerima alasan kegagalan.

# 6. Konfigurasi MQTT Client Swing Backend

Gunakan akun MQTT khusus backend. Jangan menggunakan mqttClientId yang
sama dengan salah satu perangkat karena koneksi lama dapat terputus saat
client ID duplikat.

| Parameter         | POC                           | Produksi                                     |
|-------------------|-------------------------------|----------------------------------------------|
| Broker URL        | mqtt://\<EMQX_HOST\>:1883     | mqtts://\<EMQX_HOST\>:8883                   |
| Username device   | iotswitch                     | Sebaiknya per-device atau per-venue          |
| Username backend  | Buat: swing-backend           | swing-backend-prod                           |
| Password          | Environment variable / secret | Secret manager; tidak ditulis di source code |
| Client ID backend | swing-backend-poc-01          | swing-backend-prod-\<instanceId\>            |
| Keepalive         | 30-60 detik                   | 30-60 detik                                  |
| Clean session     | false                         | false                                        |
| QoS command       | 1                             | 1                                            |

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>Perubahan jumlah client di EMQX<br />
Saat dua device aktif, EMQX menampilkan 2 clients. Setelah Swing Backend
connect, jumlah normal menjadi 3. Jika MQTTX juga connect, jumlah
menjadi 4. Ini bukan duplikasi selama Client ID masing-masing
berbeda.</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## 6.1 Environment Variables

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>MQTT_URL=mqtt://&lt;EMQX_HOST&gt;:1883<br />
MQTT_USERNAME=swing-backend<br />
MQTT_PASSWORD=&lt;SECRET&gt;<br />
MQTT_CLIENT_ID=swing-backend-poc-01<br />
MQTT_KEEPALIVE=45<br />
MQTT_ACK_TIMEOUT_MS=5000<br />
MQTT_MAX_RETRY=2</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

# 7. API Swing Apps ke Backend

Swing Apps cukup mengenal courtId. Mapping device dan channel merupakan
tanggung jawab backend.

## 7.1 Command Endpoint

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>POST /api/v1/iot/courts/{courtId}/light<br />
Authorization: Bearer &lt;token&gt;<br />
Idempotency-Key: &lt;uuid&gt;<br />
Content-Type: application/json<br />
<br />
{<br />
"action": "ON",<br />
"bookingId": "BKG-20260806-001",<br />
"source": "BOOKING",<br />
"requestedAt": "2026-08-06T07:30:00Z"<br />
}</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

Response awal:

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>HTTP 202 Accepted<br />
{<br />
"commandId": "CMD-8f6d1d",<br />
"courtId": "COURT-01",<br />
"desiredState": "ON",<br />
"status": "QUEUED"<br />
}</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## 7.2 Status Endpoint

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>GET /api/v1/iot/courts/{courtId}/light<br />
<br />
{<br />
"courtId": "COURT-01",<br />
"desiredState": "ON",<br />
"reportedState": "ON",<br />
"manualIntent": "OFF",<br />
"bookingIntent": "ON",<br />
"deviceOnline": true,<br />
"lastSeenAt": "2026-08-06T07:31:08Z",<br />
"lastCommandStatus": "SUCCESS"<br />
}</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## 7.3 Realtime Event ke Apps

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>event: iot.light.state.changed<br />
{<br />
"courtId": "COURT-01",<br />
"reportedState": "ON",<br />
"desiredState": "ON",<br />
"deviceOnline": true,<br />
"changedAt": "2026-08-06T07:31:08Z"<br />
}</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

# 8. Logika Booking dan Manual Switch

Backend menyimpan dua intent terpisah: bookingIntent dan manualIntent.
Output yang diinginkan dihitung dengan logika OR:

| desiredState = bookingIntent OR manualIntent |
|----------------------------------------------|

| bookingIntent | manualIntent | desiredState | Makna                                                                         |
|---------------|--------------|--------------|-------------------------------------------------------------------------------|
| OFF           | OFF          | OFF          | Tidak ada booking dan saklar manual tidak meminta ON.                         |
| OFF           | ON           | ON           | Lampu dinyalakan manual di luar booking; tidak mengubah status booking/court. |
| ON            | OFF          | ON           | Booking aktif; lampu harus tetap ON.                                          |
| ON            | ON           | ON           | Booking dan manual sama-sama meminta ON.                                      |

## 8.1 Klasifikasi Perubahan Manual

Karena relay dan tombol touch berada pada channel yang sama, backend
dapat menggunakan heuristic berikut:

6.  Setiap command backend membuat pending command window selama 3-5
    detik.

7.  State change yang cocok dengan pending command dianggap
    acknowledgement backend.

8.  State change tanpa pending command dianggap aksi manual dan mengubah
    manualIntent.

9.  Jika bookingIntent masih ON tetapi aksi manual mengubah relay
    menjadi OFF, backend menghitung desiredState tetap ON dan
    mem-publish ON kembali.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>Batasan teknis POC<br />
Heuristic manualIntent perlu diuji saat perangkat reboot, koneksi MQTT
putus, atau state terlambat. Untuk akurasi penuh, OpenBeken dapat
dikonfigurasi agar event tombol dan state relay dipublish sebagai sinyal
terpisah.</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

## 8.2 Event Booking

| Event               | Perubahan backend                                             | Aksi MQTT                                                  |
|---------------------|---------------------------------------------------------------|------------------------------------------------------------|
| Booking confirmed   | Jadwalkan preheat pada startAt - 10 menit dan OFF pada endAt. | Belum publish sampai waktu job.                            |
| Preheat time        | bookingIntent = ON.                                           | Publish desiredState ke relay.                             |
| Booking start       | Pastikan bookingIntent tetap ON.                              | Reconcile; publish ON jika reportedState OFF.              |
| Booking end         | bookingIntent = OFF.                                          | OFF hanya jika manualIntent juga OFF.                      |
| Booking cancelled   | Batalkan job; bookingIntent = OFF.                            | OFF jika manualIntent OFF; jika manualIntent ON, tetap ON. |
| Booking rescheduled | Hapus job lama, buat job baru.                                | Reconcile dengan waktu baru.                               |

# 9. Alur Proses

## 9.1 Booking Menyalakan Lampu

10. Scheduler mengeksekusi job preheat 10 menit sebelum jadwal.

11. Backend membaca registry court -\> deviceId -\> mqttTopic -\>
    channel.

12. Backend menyimpan command dengan status QUEUED lalu mem-publish
    payload 1.

13. OpenBeken mengubah relay dan publish state 1.

14. Backend mencocokkan state dengan command, menyimpan SUCCESS, dan
    mengirim event ke aplikasi.

## 9.2 Touch Manual Saat Booking Aktif

15. Pengguna menekan touch sehingga relay menjadi OFF dan device publish
    state 0.

16. Tidak ada pending command, sehingga backend menganggap aksi tersebut
    manualIntent = OFF.

17. bookingIntent masih ON; hasil OR tetap ON.

18. Backend mem-publish ON kembali. Aplikasi tetap menampilkan booking
    aktif dan lampu ON setelah acknowledgement.

## 9.3 Touch Manual di Luar Booking

19. Device publish state ON tanpa pending command.

20. Backend menyimpan manualIntent = ON dan reportedState = ON.

21. Court tidak ditandai booked/in use hanya karena lampu ON manual.

22. Lampu OFF ketika touch manual dimatikan atau kebijakan timeout
    manual dijalankan.

# 10. Contoh Implementasi MQTT.js

Contoh ini hanya menunjukkan koneksi, subscribe, publish, dan parsing
state. Validasi booking, database transaction, retry, dan audit log
tetap harus dibuat pada service backend.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>import mqtt from "mqtt";<br />
<br />
const client = mqtt.connect(process.env.MQTT_URL!, {<br />
username: process.env.MQTT_USERNAME,<br />
password: process.env.MQTT_PASSWORD,<br />
clientId: process.env.MQTT_CLIENT_ID,<br />
clean: false,<br />
keepalive: Number(process.env.MQTT_KEEPALIVE ?? 45),<br />
reconnectPeriod: 2000,<br />
});<br />
<br />
const deviceTopics = ["obk53C95DD4", "obk2D4378A7"];<br />
<br />
client.on("connect", () =&gt; {<br />
for (const topic of deviceTopics) {<br />
client.subscribe(`${topic}/+/get`, { qos: 1 });<br />
}<br />
});<br />
<br />
client.on("message", async (topic, payload) =&gt; {<br />
const [mqttTopic, channelRaw, suffix] = topic.split("/");<br />
if (suffix !== "get") return;<br />
<br />
const channel = Number(channelRaw);<br />
const state = payload.toString() === "1" ? "ON" : "OFF";<br />
<br />
await handleReportedState({ mqttTopic, channel, state });<br />
});<br />
<br />
export function setRelay(<br />
mqttTopic: string,<br />
channel: number,<br />
action: "ON" | "OFF",<br />
): Promise&lt;void&gt; {<br />
const payload = action === "ON" ? "1" : "0";<br />
<br />
return new Promise((resolve, reject) =&gt; {<br />
client.publish(<br />
`${mqttTopic}/${channel}/set`,<br />
payload,<br />
{ qos: 1, retain: false },<br />
(error) =&gt; (error ? reject(error) : resolve()),<br />
);<br />
});<br />
}</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

# 11. Status Command dan Data yang Disimpan

| Status     | Arti                                                              |
|------------|-------------------------------------------------------------------|
| QUEUED     | Command sudah dibuat tetapi belum dipublish.                      |
| SENT       | Publish callback berhasil; acknowledgement device belum diterima. |
| SUCCESS    | State aktual cocok dengan desired state.                          |
| TIMEOUT    | State tidak diterima dalam ack timeout.                           |
| FAILED     | Retry habis, publish error, mapping invalid, atau device offline. |
| SUPERSEDED | Command digantikan command yang lebih baru untuk relay yang sama. |

Minimal audit log: commandId, requestId, bookingId, courtId, deviceId,
channel, desiredState, previousReportedState, source, requestedBy,
timestamps, retryCount, result, dan raw MQTT topic/payload.

# 12. Online/Offline dan Rekonsiliasi

- Device dinilai online bila client terhubung atau state/heartbeat
  diterima dalam batas waktu yang disepakati, misalnya 120 detik.

- Saat backend reconnect ke EMQX, subscribe seluruh state topic lalu
  reconcile desired state terhadap reported state.

- Saat device reconnect, jangan mengirim retained command. Backend
  membaca state terbaru dan hanya mengirim command bila state tidak
  sesuai intent saat ini.

- Simpan lastSeenAt, lastConnectedAt, lastDisconnectedAt, dan
  lastStateAt.

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<thead>
<tr class="header">
<th>Fallback saat internet/broker mati<br />
Dengan POC saat ini, touch manual tetap bekerja tetapi booking otomatis
tidak dapat dijamin ketika koneksi venue ke EMQX terputus. Untuk
requirement offline penuh, tambahkan edge gateway/scheduler di venue
atau kirim jadwal terdekat ke script lokal OpenBeken sebagai fase
lanjutan.</th>
</tr>
</thead>
<tbody>
</tbody>
</table>

# 13. Keamanan

- Swing Apps tidak boleh menerima hostname, username, atau password
  MQTT.

- Gunakan TLS port 8883 untuk trafik produksi yang melewati internet;
  port 1883 hanya untuk POC/transisi atau jaringan privat.

- Buat username backend terpisah dari username device.

- Batasi publish/subscribe dengan authorization/ACL per topic.

- Simpan password di environment/secret manager dan lakukan rotasi
  berkala.

- Dashboard EMQX tidak dibuka ke publik tanpa firewall, VPN, atau
  reverse proxy yang aman.

## 13.1 Rancangan Hak Akses

| Principal        | Publish                         | Subscribe                       |
|------------------|---------------------------------|---------------------------------|
| OpenBeken device | \<ownTopic\>/+/get              | \<ownTopic\>/+/set              |
| Swing backend    | \<registeredDeviceTopic\>/+/set | \<registeredDeviceTopic\>/+/get |
| MQTTX developer  | Hanya topic POC; akun sementara | Hanya topic POC; akun sementara |

# 14. Test Plan POC

| No. | Skenario                            | Hasil yang diharapkan                                                                    |
|-----|-------------------------------------|------------------------------------------------------------------------------------------|
| 1   | Identifikasi unit 2-gang dan 3-gang | Client ID dan gangCount tercatat benar di registry.                                      |
| 2   | Publish channel 1/2/3 satu per satu | Relay fisik sesuai mapping; ch0 hanya backlight dan diabaikan backend.                   |
| 3   | ON/OFF dari backend                 | Command SENT lalu SUCCESS setelah state ack.                                             |
| 4   | Touch manual di luar booking        | manualIntent berubah; booking status tidak berubah.                                      |
| 5   | Touch OFF saat booking aktif        | Backend mengembalikan relay ke ON.                                                       |
| 6   | Booking end dengan manualIntent OFF | Relay menjadi OFF.                                                                       |
| 7   | Booking end dengan manualIntent ON  | Relay tetap ON.                                                                          |
| 8   | Cancel saat preheat/booking aktif   | bookingIntent OFF dan output mengikuti manualIntent.                                     |
| 9   | Putus Wi-Fi device                  | Apps menampilkan offline; command timeout/failed dengan alasan jelas.                    |
| 10  | Restart EMQX/backend/device         | Koneksi kembali dan desired/reported state direconcile tanpa retained command berbahaya. |
| 11  | Duplikat requestId                  | Tidak membuat command ganda; response mengembalikan command sebelumnya.                  |
| 12  | MQTTX ikut connect                  | Client count bertambah normal tanpa memutus device/backend.                              |

# 15. Acceptance Criteria

- Kedua perangkat dapat dikontrol per relay dari endpoint backend.

- Mapping court-device-channel tersimpan di database, bukan hard-code di
  aplikasi.

- Status aplikasi berasal dari reported state, bukan hanya dari tombol
  yang terakhir ditekan.

- Preheat, end booking, cancellation, dan manual OR logic lulus test
  plan.

- Command memiliki idempotency, timeout, retry terbatas, dan audit log.

- Credential MQTT tidak pernah dikirim ke Swing Apps atau ditulis dalam
  repository.

- Backend dan setiap device memakai Client ID unik.

# 16. Data yang Masih Perlu Dikonfirmasi

| Item                              | Nilai yang perlu diisi                                       |
|-----------------------------------|--------------------------------------------------------------|
| EMQX host/domain                  | \<EMQX_HOST\>                                                |
| Port POC/production               | 1883 / 8883                                                  |
| Client ID unit 2-gang             | Tentukan melalui tes fisik                                   |
| Client ID unit 3-gang             | Tentukan melalui tes fisik                                   |
| Short Name/topic root tiap device | Verifikasi pada halaman MQTT OpenBeken                       |
| Mapping channel ke relay/court    | Verifikasi channel 1, 2, dan 3                               |
| Kebijakan manual ON timeout       | Tetap ON sampai dimatikan / auto-off setelah durasi tertentu |
| Offline fallback produksi         | Edge gateway atau local schedule OpenBeken                   |
| Backend stack dan deployment      | Node.js/Java/.NET dan jumlah instance                        |

# 17. Referensi Teknis

OpenBeken repository dan kemampuan MQTT/multi-relay:
https://github.com/openshwprojects/OpenBK7231T_App

OpenBeken FAQ - kontrol MQTT dan konsep channel:
https://github.com/openshwprojects/OpenBK7231T_App/blob/main/docs/faq.md

OpenBeken command reference - publish, MQTT config, SetChannel:
https://github.com/openshwprojects/OpenBK7231T_App/blob/main/docs/commands.md

EMQX security guide:
https://docs.emqx.com/en/emqx/latest/access-control/security-guide.html

EMQX TLS listener:
https://docs.emqx.com/en/emqx/latest/network/emqx-mqtt-tls.html

MQTT.js: https://github.com/mqttjs/MQTT.js

# Lampiran A. Bukti Dua Client Terhubung

Screenshot EMQX Clients menunjukkan dua perangkat OpenBeken dengan
Client ID unik dan status Connected.

*Tampilan EMQX Clients, 6 Agustus 2026*
