# Changelog

## 1.9.11 - 2027-01-02

Update ini ngambil sebagian isi Baileys 7.4.0, plus satu fix keamanan penting. Sebaiknya langsung upgrade ya. Gak perlu login ulang.

### Keamanan
- Teks base64 yang rusak di data protobuf (misalnya thumbnail atau JSON pesan dari orang lain) dulu bisa bikin sisa memori bot ikut masuk ke pesan. Sekarang udah ditutup (GHSA-fx4p-8mp6-vxg4).

### Dari Baileys 7.4.0
- Sebagian perubahan di modul WABinary, WAUSync, Types, dan beberapa Utils yang bisa digabung tanpa bentrok.
- Ini belum semua isi 7.4.0. Auth store SQL baru, tombol pembayaran, form, group call, dan sebagian besar fix pengiriman/penerimaan pesan belum ikut.

### Fitur baru
- `buildPaymentButton` dan `makePixCode` dari Baileys 7.4.0 (pembayaran Brasil: Pix, boleto, link bayar). Pakainya: `nativeFlow: [{ name, buttonParamsJson: JSON.stringify(params) }]`. Belum dites di WhatsApp asli.

### Lainnya
- Nambah credit `@rexxhayanasi/elaina-baileys` (rilis utama elaina-baileys).

## 1.9.10 - 2026-12-29

Update kali ini isinya beresin bug. Sebaiknya langsung upgrade ya. Gak perlu login ulang, dan gak ada API yang dihapus.

# Keamanan
- **Link preview**: ada halaman web yang bisa bikin bot nge-freeze pas dibaca preview-nya (ReDoS). Ini kena kalau kamu gak pasang link-preview-js. Sekarang udah aman.
- **Anti-delete** (createAntiDeleteUpsertHandler): dulu orang dari chat lain bisa bikin seolah-olah ada pesan yang dihapus di chat atau grup lain. Sekarang udah gak bisa.
- **Yang dibenerin**
  - Kalau satu listener event error, listener yang lain tetap jalan. Errornya dicatat di log.
  - Atribut angka atau boolean di node custom gak lagi ngerusak paket yang dikirim.
  - toNumber sekarang bener baca angka besar.
  - deleteSession pakai nomor HP sekarang ikut hapus session LID-nya.
  - Pesan yang dihapus lawan chat di chat pribadi sekarang udah kebaca sama anti-delete.
  - **useSingleFileAuthState**: kalau file session rusak, gak lagi diam-diam diganti session baru.
  - **useSingleFileAuthState**: kalau gagal nyimpen, sekarang muncul error, gak pura-pura berhasil.
  - **useSingleFileAuthState**: dipanggil dua kali buat file yang sama gak bikin datanya saling nimpa lagi.

## Perlu kamu tahu
Kalau file session rusak dan backup .bak-nya juga gak bisa dipakai, bakal muncul AuthFileCorruptError. Jangan lupa di-handle di bot kamu.
Sekarang file .bak dibuat otomatis. Jaga baik-baik, isinya sama rahasianya kayak file session.
Tag <meta> atau <link> yang kepanjangan (lebih dari 4096 karakter) bakal dilewatin sama link preview bawaan.

## 1.9.9 - 2026-12-27

### Ditambah
- **Form di dalam chat** (`interactive.form`): langkah `choice`, `pills` (dengan pertanyaan lanjutan) dan `text`; jawaban terbaca di `getInteractiveResponse(msg).answers`. Mengikuti Baileys PR #3433 dan #3469.
- **Private relay grup**: `sock.sendPrivateRelay(groupJid, content, { mode: 'include' | 'exclude', target })` dan `sock.resetGroupSenderKey(groupJid)`.
- Shortcut `sock.aiRich()` dan `sock.sendRichHtml(jid, { title, html })`.

### Diperbaiki
- Permintaan kirim ulang untuk pesan yang dikirim langsung ke sebagian anggota grup (`groupDirectReceivers`) kini hanya dilayani untuk penerimanya.

## 1.9.8 - 2026-12-27

### Dokumentasi
- Contoh tombol salin kode dan kartu offer di README (mengikuti dokumentasi Baileys PR #3471; kodenya sudah ada di Elyrine).

## 1.9.7 - 2026-12-27

### Diperbaiki
- QR di terminal tidak tergambar (`encodeQR returned no ascii QR`): `encodeQR` dari starforge 0.3.3 mengembalikan `getAscii()`, bukan properti `ascii`.

## 1.9.6 - 2026-12-26

### Ditambah
- **Shared group history** (port Baileys 7.3.1): `sock.sendGroupHistory(groupJid, penerima, pesan, opsi)` membagikan maksimal 100 pesan dari 30 hari terakhir hanya ke anggota yang dipilih, lalu mengirim notice ke grup.
- Terima history: opsi `autoImportGroupHistory: true` atau `sock.importGroupHistoryBundle(msg)`; pesan muncul lewat `messaging-history.set`.
- Setelan grup: `sock.groupMemberShareHistoryMode(jid, 'all_member_share' | 'admin_share')`, opsi `memberShareGroupHistoryMode` di `groupCreate`, field yang sama di metadata grup, dan `groups.update` saat diubah.
- Toggle history per chat: `sock.chatModify({ groupHistoryToggle: true }, jid)`; perubahan dari device lain muncul di `chats.update`.
- Pairing baru mendaftarkan dukungan `supportGroupHistory`.
- Penerima dan retry dicocokkan per jenis alamat (nomor / LID), jadi nomor yang digitnya sama dengan sebuah LID tidak dianggap orang yang sama.

## 1.9.5 - 2026-12-26

Rilis keamanan: port perbaikan Baileys 7.3.1. Disarankan semua pengguna upgrade. Tidak perlu login ulang, tidak ada API yang dihapus.

### Keamanan
- **Kirim ulang pesan** (GHSA-x2pr-g2wh-m7pq): retry receipt untuk grup, status, dan reaksi status kini hanya dilayani bila peminta memang penerima pesan. Kalau tidak ada di daftar anggota milik aplikasi (`cachedGroupMetadata`), daftar terbaru diambil dari WhatsApp dulu. Setelah restart, pesan grup hanya dikirim ulang ke anggota grup. File baru: `lib/Utils/retry-recipients.js`.
- **Log** (GHSA-pp2h-42hr-fw78): media key / path history sync dan rahasia akun (termasuk kode rahasia chat terkunci) tidak lagi ditulis ke log.
- **ffmpeg** (GHSA-7jgx-6q7c-cxq7): ffmpeg hanya boleh membaca format video dan protokol yang diperlukan, sehingga playlist yang menyamar sebagai video tidak bisa membuka file lain; proses dihentikan bila macet (60 detik, 180 detik untuk konversi stiker). Berlaku juga untuk `probeVideo`, konversi stiker, dan thumbnail di MessageBuilder.
- **History sync** (GHSA-9xf3-r85r-v86j, GHSA-mxpf-29q3-gxf6): satu bagian history dibatasi 256 MB setelah dibuka.
- GHSA-jh5r-fcvq-7393 (shared group history): fiturnya baru ada di 1.9.6, sudah termasuk perbaikan ini.

### Perlu diperhatikan
- Log lama (level info ke bawah) dari versi sebelumnya sebaiknya dianggap rahasia. Hapus baris `got history notification`, `processing sync action`, dan `unprocessable update` sebelum membagikannya.
- Daftar penerima hanya diingat selama proses berjalan. Kalau mengirim status ke orang tertentu, periksa `key.participant` di `getMessage` (itu device yang meminta).

## 1.9.4 - 2026-12-24

### Diperbaiki
- Login QR di terminal: kalau `encodeQR` gagal atau tidak menjawab, QR tidak pernah muncul dan tidak ada event `connection.update` dengan `qr` (gagal diam-diam, terlihat di log mode debug: `pair-device` diterima tetapi tidak ada QR sampai server menutup stream sekitar 210 detik kemudian). Sekarang `encodeQR` diberi batas 5 detik; bila gagal, teks QR mentah dicetak ke console dan tetap dikirim lewat `connection.update`, dan kegagalannya dicatat (`qr.generated`, `qr.encoded`, `qr.encode.error` di mode debug).

## 1.9.3 - 2026-12-24

### Ditambah
- **Mode debug** untuk login Android (dan koneksi/pairing pada umumnya). Aktifkan dengan env `ELYRINE_DEBUG=android` (atau `pairing`, `frames`, `all`, `1`), atau `makeWASocket({ elyrineDebug: true })`. Jejak tiap tahap ditulis ke console (`[ELYRINE-DBG]`) dan ke file JSON-lines `./elyrine-debug.log` (ubah dengan `ELYRINE_DEBUG_FILE`, matikan console dengan `ELYRINE_DEBUG_CONSOLE=0`).
- Yang dicatat: konfigurasi (browser, Android atau bukan, `spoofAndroid`, versi WA, sesi tersimpan, routing), handshake server, ringkasan `ClientPayload` yang dikirim (platform, osVersion, device, webInfo, ukuran data pairing), 60 frame pertama tiap koneksi, `CB:failure` / `stream:error` lengkap, `pair-device`, `pair-success`, permintaan pairing code (platform dan jawaban server), `connection.update`, alasan koneksi berakhir beserta petunjuk arti kodenya.
- Kunci, creds, dan isi pesan tidak pernah ditulis; hanya ukuran dan sidik jari pendek.
- File baru: `lib/Utils/debug-trace.js` (+ `.d.ts`).

### Diubah
- CHANGELOG: catatan "belum dites ke WhatsApp asli" dihapus.

## 1.9.2 - 2026-12-24

Port dari Elaina Baileys 1.5.1. Perubahan tombol CTA / `cta_copy` milik Elaina sengaja tidak diikutkan.

### Ditambah / diperbaiki
- MessageBuilder: `send()` di builder dasar, ButtonV2, Carousel, serta `AIRichExtras` kini memakai `getBuilderBizNode(message)` (diturunkan dari `getBizNodeForMessage`) sebagai ganti node `<biz>` yang ditulis langsung. Fallback tetap node `mixed` seperti sebelumnya, jadi hasil untuk pesan interaktif tidak berubah. `edit()` builder dengan `edit: '1'` sudah ada sejak sebelumnya.
- Ack ganda: `lib/Utils/ack-dedupe.js` (baru). Ack yang sama (tag, id, from, participant, recipient, type, kode error) dalam jendela 1,5 detik tidak dikirim dua kali, pengiriman bersamaan digabung, ack yang gagal boleh dikirim ulang, stanza `<status>` tidak pernah dideduplikasi. Dipasang pada `sendMessageAck`.
- `<stream:error><ack/>` dengan kode 500 kini dianggap `connectionClosed` (428), bukan `badSession`, jadi sesi tersimpan tidak ikut dibuang karena gangguan sementara.
- Voip (baileys-voip): relay `node-datachannel` bisa disetel lewat env `VOIP_RELAY_TIMEOUT_MS`, `VOIP_PORT_RANGE=awal-akhir`, `VOIP_BIND_ADDRESS`, dan `VOIP_DEBUG=1` (log `[VOIP-RELAY]` untuk status ICE).
- Versi WhatsApp Web 2.3000.1060532718.
- `lib/callplay.js` (di sisi bot): ekspor `isCallplayCall(id)` agar anti-call tidak menolak panggilan keluar sendiri.

### Tidak diikutkan (Elaina 1.5.1)
- Perubahan tombol CTA / `cta_copy` dan nama native flow per tombol (diminta tidak dimigrasikan).
- Ack stanza `<status>` dengan `from` = id sendiri, `account-health` (`accountFailure`/`accountStatus` pada `connection.update`), pengganti `TextDecoder` untuk Node tanpa ICU, `frame-callbacks`, `helper/elaina`. Belum dinilai aman/perlu untuk Elyrine.

## 1.9.1 - 2026-12-24

### Perbaikan
- Voip (baileys-voip): kunci panggilan dari WASM berupa `Uint8Array`, sedangkan libsignal meminta `Buffer`, sehingga semua device gagal di-enkripsi dan panggilan berhenti dengan `No devices could be keyed`. Sekarang data dibungkus `Buffer.from(...)` saat enkripsi, saat dekripsi, dan pada ciphertext yang dikembalikan.

## 1.9.0 - 2026-12-23

- Engine voip kedua: `baileys-voip` 0.1.1 (WhiskeySockets, MIT) dari salinan elaina-baileys, dipasang di `lib/Voip/baileys-voip/` dan dihubungkan ke socket Elyrine lewat `dist/baileys-shim.js` (tc token, codec biner, helper jid). Impor lewat `elyrine-baileys/lib/Voip/baileys.js`. Voip lama di `lib/Voip` tidak diubah.
- Alasannya: engine lama (relay lewat `@roamhq/wrtc`) macet di "menghubungkan" dan berakhir panggilan tak terjawab. Engine baru memakai `node-datachannel` (peer dependency opsional baru).
- Diuji di sandbox: modul termuat, WASM jalan, `place()` mengirim stanza `offer`. Versi 0.1.1, belum ada UDP dialer Android milik 0.1.3.
- `NOTICE.md` mencantumkan kredit baileys-voip.

## 1.8.1 - 2026-12-23

Sisa fitur Baileys 7.3.0 yang tadinya belum dipindah.

- `addPollOption` untuk grup: tambah opsi ke poll yang sudah ada lewat `sendMessage`, terenkripsi dengan secret poll, stanza membawa `<meta polltype="add_option">` termasuk saat retry. File baru `Utils/proto-wire`.
- Video dan audio dikirim dengan `streamingSidecar` sehingga video bisa diputar saat masih diunduh (#3200). Sidecar dari pemanggil dibuang.
- Mimetype audio dibaca dari header file (Ogg, MP4/M4A, MP3, AAC, WAV, AMR, FLAC) sebelum deteksi lama; durasi video MP4 fragmented dibaca dari track video; `audio-duration` diganti versi 7.3.0; `getAudioMimetype` diekspor.
- Transport media: dukungan undici dispatcher (ProxyAgent) untuk upload dan download, Bun memakai `node:https`, header tidak ikut ke host lain saat redirect, file tmp original dibuat mode 0600, error tulis file menghentikan enkripsi; `fetchLatestBaileysVersion` menerima `agent`; upload cover bisnis mengirim `media_id`.
- `useSqliteAuthState(path, db, { driver })` bisa memaksa `bun:sqlite`, `node:sqlite`, atau `better-sqlite3`.
- Skip fetch prekey chat LID (#3221) ternyata sudah ikut di 1.8.0 lewat perubahan `getUSyncDevices`; catatan "tidak dipindah" di 1.8.0 keliru soal ini.
- Tetap tidak dipindah: voip Android (`baileys-voip` 0.1.3 adalah package terpisah yang tidak dipakai Elyrine, voip Elyrine tetap `lib/Voip`), infrastruktur test Bun (CI Baileys), perubahan status-handshake libsignal, PR dokumentasi, `link-preview` (Elyrine memakai preview bawaan Addon).

## 1.8.0 - 2026-12-23

Port Baileys 7.3.0.

- Tombol: node `<biz>` kini `native_flow v="9" name="mixed"` dan list selalu `product_list v="2"`; pesan interactive di-patch per device (HP dan linked device) termasuk saat retry; kartu offer untuk tombol `cta_copy` tunggal dengan opsi `copyButtonFormat` (#3199, #3241, #3254).
- Poll dan event: `pollVote`, `eventResponse` lewat `sendMessage` (secret dari `getMessage` atau `messageSecret`), `event.reminderOffsetSec`, hash vote poll base64 diperbaiki, `keep` / `unkeep` cukup dengan key, `requestLocation` (#3175, #3182, #3253).
- Moderasi grup: `groupAllowAdminReports`, `groupFetchAdminReports`, `groupReportMessageToAdmins`, metadata `allowAdminReports` dan `suspended` (#3132, #3194).
- Reliabilitas: tabrakan id app-state sync key (#3227), mutasi REMOVE dilewati, resend retry hanya ke device peminta + `forgetGroupSenderKey` (#3237), cache device per `user@server`, `mapYielding` untuk batch node peserta (#2957), `generateRegistrationId` tidak pernah 0, `BufferJSON` lebih ketat, versi WA Web 2.3000.1060042243.
- File baru: `Utils/map-yielding`, `Socket/device-cache`, `Utils/app-state-keys`, `Utils/message-secret-crypto`, `Utils/message-addon-send`, `Utils/headers`, `Utils/http-request`.
- Tidak dipindah: `addPollOption`, skip fetch prekey chat LID (#3221), video progresif saat download (#3200), deteksi mimetype audio, infrastruktur test Bun dan helper proxy, voip Android 0.1.3, perubahan status-handshake libsignal, PR dokumentasi.
- Peringatan dari rilis asli: jangan install `gifted-btns` bersama Baileys.

## 1.7.0 - 2026-12-19

Port Baileys 7.2.4.

- Scheduled messages: opsi kirim `scheduledTimestamp`, `sock.unscheduleMessage(jid, key)`, pesan terjadwal masuk dibuka dan diposting saat waktunya, batas 419 jadi `HttpError` yang jelas (#3163, #3165). Helper lama `Utils/scheduled-message.js` tidak diubah.
- Sticker pack native: konten `stickerPack`, `downloadMediaMessage` dan `updateMediaMessage` mendukung `stickerPackMessage` (#3180). Key Lia `cover`/`stickers` tetap jalan.
- Username: `getUsername`, `setUsername`, `removeUsername`, `checkUsernameAvailability`, `setUsernameKey`, `removeUsernameKey`, `resolveUsername`, `fetchUsernames`; username dari grup, receipt, dan blocklist masuk ke `contacts.update`; `creds.me.username` ikut sinkron (#3183, #3185).
- Tombol: `replyButtons`, `interactive`, dan `list` dikirim dengan node `<biz>` polos (`native_flow name="mixed"`, `list type="single_select" v="2"`), termasuk saat retry, memperbaiki tombol yang kadang tidak muncul (#3184). `replyButtons` kini berupa interactive native flow quick reply. Opsi `{ hostedBiz: true }` mempertahankan node hosted lama. Key Lia (`buttons`, `interactiveButtons`, `secureMetaServiceLabel`) tidak berubah.
- `fetchBlocklist` mengirim event `blocklist.set`; `LabelColor` dan `LabelAssociationType` diekspor dari root; `getAggregateResponsesInEventMessage` diperbaiki (#3191).
- Header image/video/dokumen di pesan interactive ikut terbaca oleh `extractMessageContent`.
- Tipe (.d.ts) untuk method baru ditambahkan.
- Tidak dipindah: #3179 (sqlite `node:sqlite`, sudah didukung `use-sqlite-auth-state`), PR dokumentasi #3187–#3190, penolakan `buttonsMessage` mentah (sengaja dipertahankan agar kode pengguna Elyrine tidak rusak), pembelajaran username dari key pesan masuk (sudah ditangani upsertMessage Elyrine), metadata scheduled di history sync.

## 1.6.1 - 2026-12-16

Atribusi dan penghapusan fitur yang tidak berfungsi.

- Credit elaina-baileys dilengkapi sesuai permintaan pengembangnya (issue #1): tautan repo asli https://github.com/rexxzyid/elaina-baileys dan nama package `@rexxhayanasidev/elaina-baileys` ada di README (tabel sumber dan bagian Credits), NOTICE.md (section baru), dan `contributors` di package.json. `NOTICE.md` ikut terbit di npm.
- Dihapus karena tidak berfungsi: fitur newsletter status (`sendNewsletterStatus`, `sendNewsletterStatusReaction`, `revokeNewsletterStatus`, `getNewsletterStatuses`, `getNewsletterStatusUpdates`) beserta `lib/Utils/newsletter-status.*`, tipe, dan bagian README/NOTICE-nya. Opsi `newsletterStatus` di modern messages dan `albumParentKey` tidak diubah.
- Permintaan maaf kepada pengembang elaina-baileys ditambahkan di bagian paling bawah README.
- Tautan lama `github.com/rexxhayanasi` diganti ke repo asli.

## 1.6.0 - 2026-12-16

Port Baileys 7.2.3.

- Reaksi channel dikirim sebagai `<reaction>` dengan `server_id` dan menunggu ack; `newsletterReactMessage` melempar error kalau ditolak (#3141).
- Balasan di channel mengutip post; kutipan dari chat lain dibuang; link di post baru dikirim sebagai link post (#3144).
- Reaksi ke status kontak sampai ke pemilik status dan device sendiri (#3150).
- `updateProfileStatus` memakai request baru (About), kosong = hapus (#3151).
- Receipt untuk pesan sendiri di chat 1:1 punya alamat yang benar (#3140); receipt yang gagal tidak membuang pesan (#3143).
- `shouldIgnoreJid` tidak memblokir pesan sync dari device sendiri (#3145).
- Keep-alive menutup koneksi mati (408); edge routing tersimpan dipakai lagi (#3146, #3137).
- Retry: HP ditanya sekali, tidak untuk pesan yang tidak bisa dikirim HP (sender_drop, hosted, bot, view-once, lebih dari 14 hari); permintaan dibatalkan kalau pesan datang (#3142).
- Hitungan retry dibaca sekali per request (#3149); pesan grup bisa dikirim ulang ke beberapa anggota (#3124).
- Pesan dari HP (placeholder resend) punya event `messages.upsert` sendiri dengan `requestId` (#3156).
- Chat pin tetap setelah scan QR pertama (#3152); `chats.update` membawa timer disappearing chat 1:1 (#3153).
- Username masuk ke `key.remoteJidUsername` / `key.participantUsername` (#3155); anggota grup ganti nomor sampai ke `group-participants.update` (#3123).
- Download media (termasuk history sync dan app state) lewat `fetchAgent` (#3154).
- Perbaikan kecil: `HttpError` menggantikan `Boom` yang tertinggal, `logger` di newsletter.
- Belum dipindah: tipe `newsletterMetadata` baru (#3147), wrapper `sock.downloadMediaMessage` dengan agent per panggilan.

## 1.5.0 - 2026-12-15

Port Baileys 7.2.2.

- Sticker dengan suara: `sendMessage(jid, { sticker, sound })` (Ogg Opus / MP4-M4A, maks 1MB & 30 detik).
- Kirim ke kontak tetap jalan walau device sendiri tidak bisa dienkripsi (#3101).
- macOS Desktop dengan full history connect lagi (#3128); pairing code menerima nama browser custom (#3129).
- Retry mengikuti WA Web & menghormati `maxMsgRetryCount`; counter tidak hilang saat gagal (#3107, #3113).
- Chat restricted masuk sebagai placeholder + alasan `sender_drop` (#3127).
- Hardening: pesan diterima tidak lagi di-cache untuk retry (inferensi dari advisory keamanan Baileys, detail aslinya tidak tersedia).
- Download ranged (`startByte`/`endByte`) diperbaiki (#3108).
- Produk create/update/delete via GraphQL (tidak timeout lagi) (#3130).
- `makeKeyedMutex().exclusive()` (#3058).
- Chat assignment (#3110, versi minimal): `assignChat(jid, agentId)`, `unassignChat(jid)`, event `chat-assignment.update`.
- Sudah ada di Elyrine: #3102, #3104. Tidak berlaku: #3080, #3119.

## 1.4.5 - 2026-12-14

Completes the WAProto sync with elaina-baileys 1.5.0. Everything is additive; nothing that was in elyrine was changed.

- feat(proto): 24 new message types: `LIDMigrationMapping`, `LIDMigrationMappingSyncPayload`, `Reportable`, `RecoverableHistoryConversation`, `StatusPixKey`, `ConversationDraft`, `DraftMessageSync`, `PaymentMoney`, `OrderDetails`, `OfferClaim`, `PaymentTransactionMetadata`, `PaymentTransactionInfo`, `BotResponsePartMetadata`, `DeviceCapabilities.{DraftSync,AiMuseJarvisGzip,RecentConversationsOnDemand}`, `Message.ChatModeFutureProof`, `Message.CompanionRecoveryKeyDistribution`, `Message.Call.ReasonForCalling`, `Message.ProtocolMessage.SyncRequestMutationRetry`, `Message.StickerPackMessage.Sticker.Audio`, `SessionStructure.PendingKyberPreKey`, `SyncActionValue.{TeeClusterAssignmentAction,BusinessFolderChatPreferenceAction}`.
- feat(proto): the remaining fields on existing classes: `DeviceCapabilities` (draftSync, recentConversationsOnDemand, aiMuseJarvisGzip), `Conversation.draft`, `Field.notReportableMinVersion`, `InteractiveAnnotation` (pixKey, sticker), `MsgOpaqueData` (pollShuffleOptions, openingEncryptionNoticeOrigin), `ProtocolMessage` (companionRecoveryKeyDistribution, syncRequestMutationRetry, draftMessageSync), `CompanionEphemeralIdentity.offeredSuite`, `PrimaryEphemeralIdentity.selectedSuite`, `BotMetadata.responsePartMetadata`, `SessionStructure.pendingKyberPreKey`, `WebMessageInfo.paymentTransactionInfo`, `Sticker.audio`, `SyncActionValue` (teeClusterAssignmentAction, businessFolderChatPreferenceAction), `Call.reasonForCalling`, `MessageContextInfo.chatModeFutureProof`, `HistorySync` (spieKey, omittedConversationsProvided, repeated omittedConversations).
- enum fields (`chatMode`, `keyType`, `action`, `clearReason`, `offeredSuite`, ...) are plain numbers, not named enums.
- skipped on purpose: `Conversation.unreadReplyToMyMessageCount`, `ExtendedTextMessage.faviconMMSMetadata` (elyrine already has it as `faviconMmsMetadata`).
- checked with 39 encode/decode/fromObject/toObject round trips and field-number collision checks; `index.d.ts` was not type-checked (no tsc here). Not run against WhatsApp.

## 1.4.2 - 2026-12-14

Ports the rest of elaina-baileys 1.5.0 plus the built-in View Once.

- feat(view-once): socket option `viewOnce: { placeholderResend, spoofAndroid }` (both default `false`). `readViewOnce(conn, quoted, { store })` reads a view-once message, through the in-memory store (`loadMessageById`, two-way PDO aliases) or from the quoted message directly. `spoofAndroid` logs in as Android (no `webInfo`).
- behavior change: an unavailable `view_once` placeholder is now acked without a PDO resend unless `viewOnce.placeholderResend` is `true`.
- feat(audio-sticker): `buildAudioStickerMessage`, `prepareAudioStickerMessage`, `sock.sendStAudioMessage(jid, content, options)` (sticker, image or video in; ffmpeg for video).
- feat(interactive): structured `interactive`, `replyButtons`, `template`, `list`, `nativeFlowResponse` content in `generateWAMessageContent`, plus the builders in `Utils/interactive` and the new native flows (`account_authentication_request`).
- feat(ai-rich): MessageBuilder/AiRich updated to the Elaina version (code, map, latex, grid image, dynamic submessages, A2UI choices).
- feat(newsletter): `view_role` is always sent on metadata queries; `newsletterUpdateAdminProfileSetting`, `newsletterUpdateReactions`. The new METADATA query id is tried first and retried once with the legacy id on 400/404. Mex errors now carry the query id.
- feat(theme): `sock.setThemeGroup` and `Utils/chat-theme` (wallpaper presets, stock wallpapers); `relayMessage` takes `mediaType` and `messageType` overrides.
- feat(media): ffprobe fallback (`probeVideo`) for video duration and size when moov metadata is missing (group status video); `getStream` accepts uppercase `HTTPS://` and `DATA:`.
- chore: WhatsApp client revision `2.3000.1058857603`.
- feat(proto): 18 additive WAProto fields from 1.5.0 (ExtendedTextMessage.canonicalUrl, HydratedURLButton.webviewInteraction, HistorySyncConfig.supportDraftSync/supportOmittedConversationIndex, ProtocolMessage.messageEditDisplayType, Message.newsletterFollowerInviteMessage/newsletterAdminProfileMessageV2, AIRichResponseUnifiedResponse.gzipData, and others). Nothing existing was changed; field numbers were checked against the old classes for collisions, and encode/decode round trips pass.
- not ported: GroupCipher Rust bridge (new dependency), the other 1.5.0 proto types and fields (DraftSync, payment, Conversation.draft and similar new types), `edit=1` AiRich edit specifics, Elaina `modern.js` helpers.
- everything was checked offline only (syntax, stubs, proto round trips); none of it was run against WhatsApp.

## 1.4.0 - 2026-12-13

Ports the browser and media variant updates of elaina-baileys 1.5.0.

- fix(browser): the Android path works again. `Browsers.android(browser, version?)` is now `['Android', browser, version]` (it was `[browser, 'Android', '']`), and the Android check (`isAndroidBrowser`) looks at the OS and the browser name, so both shapes are detected. Login payload `Platform.ANDROID` without `webInfo`, and the companion `platformType` `ANDROID_PHONE`, follow from it.
- feat(browser): `Browsers.appropriate(name)` returns the tuple for the host OS (`Mac OS`, `Windows`, `Android` on Termux, `Ubuntu`) with the real OS release. Names and versions are validated by regex, with a stepped fallback (OS default version, then `['Ubuntu', 'Chrome', '22.04.4']`), so a bad value never throws while the socket starts. Every `Browsers.*` helper takes an optional version.
- feat(browser): `makeSocket` runs the configured `browser` through `sanitizeBrowser`; the old `['Chrome', 'Android', '']` shape is still accepted and mapped to `['Android', 'Chrome', '14.0.0']`. New exports: `isAndroidBrowser`, `sanitizeBrowser`, `BrowserTuple` type.
- feat(media): `getMediaVariants(messages)` and `getMediaVariant(message, messages, { quality })` group HD, HEVC and motion-photo children with their SD parent through `messageAssociation`.
- the Android login path was exercised only up to the login payload; it was never run against WhatsApp.
- already in elyrine: the Message proto types of 1.5.0, MP4 moov video metadata, animated WebP detection, the same-chat reply `remoteJid` fix.
- not ported: the Rust GroupCipher (`wangcap-id-bridge`), `sendStAudioMessage` / audio sticker payload, AiRich edits (`edit=1`), interactive message delivery without `additionalNodes`, group status video metadata, newsletter admin profile mutation, wallpaper update, WA client revision bump.

## 1.3.5 - 2026-12-12

Ports three modules from Elyra Labs baileys.

- feat(utils): `sendHumanized(sock, jid, content, options?, sendOptions?)`: `composing` / `paused` presence, a delay sized by the text (`wpm`, `minDelayMs`, `maxDelayMs`, `jitter`) and a per-chat queue so messages go out in order. `typing: false` and `queue: false` turn parts off.
- feat(utils): anti-delete: `MessageStore` (in memory, TTL and per-chat limit), `createMessageStoreHandler`, `createAntiDeleteHandler` (`messages.update` revokes), `createAntiDeleteUpsertHandler` (revoke protocol messages), `isDeleteMessage`, `getDeletedMessageKey`.
- feat(usync): `USyncBusinessProtocol`, `USyncPictureProtocol`, `USyncSidelistProtocol`, `USyncFeatureProtocol`, with `USyncQuery.withBusinessProtocol/withPictureProtocol/withSidelistProtocol/withFeatureProtocol` and `USyncUser.withPictureId/withVerifiedNameSerial/withBusinessProfileTag/withSidelistDelete`. The `side_list` of a result is now parsed into `sideList`.
- not ported: Elyra's text status protocol, `bad-mac-handler` (replaced by the retry-reason fix in 1.3.4, it deleted session files), the bot framework and its builders.
- the humanizer and the anti-delete store were exercised with stubs; the new USync protocols were only syntax-checked and never sent to WhatsApp.

## 1.3.4 - 2026-12-12

Ports the fixes of Baileys 7.2.1 that apply to elyrine.

- fix(catalog): `getCatalog()` and `getCollections()` use the MEX queries WhatsApp Web uses (no more 408 timeouts) and address the owner by LID when known. Return types unchanged. `productCreate/Update/Delete` are untouched.
- fix(retry): the resend budget is charged once per accepted id (`maxMsgRetryCount` now allows what it says); every id of a batched retry receipt is checked on its own.
- fix(media): videos sent without `seconds`/`width`/`height` get them from the MP4 file (rotation aware, caller values win); animated WebP stickers get `isAnimated` from the file. New exports in `Utils/messages-media`: `getVideoMetadata`, `isAnimatedWebp`, `isAnimatedWebpFile`; new `Utils/audio-duration`.
- fix(messages): quoted replies in 1:1 chats no longer set `contextInfo.remoteJid` when the quoted key only differs by device suffix or LID/PN alias; `ptvMessage` gets `mediatype="ptv"`; poll option lookup knows `pollCreationMessageV5/V6`.
- fix(retry): a decryption failure now carries its reason into the retry receipt (ported from elaina-baileys). `Bad MAC` / `No matching sessions` map to `SignalErrorBadMac`, missing session or sender key to `SignalErrorNoSession`; `decrypt()` returns the code and `sendRetryRequest(node, forceIncludeKeys, errorCode)` sends it in `<retry error>`. A MAC error now recreates the session immediately (the rule already existed in `MessageRetryManager` but was never fed a code). The session is only deleted for a failed 1:1 `msg` / `pkmsg` payload, never for a failed sender key, and in groups it is the participant's session, not the group's. Expected session failures are logged at debug instead of error. No session files are removed beyond that one session.
- fix(send): when WhatsApp refuses the pre-keys of some devices the send goes to the devices that can be reached and fails only when none is left (1:1 and group sender keys).
- fix(send): device lookups force-refresh sessions only for newly mapped LIDs. `lidMapping.getLIDsForPNs(pns, { useUSync: false })` is a local-only lookup.
- fix(usync): the bot profile protocol reads the `<bot>` node and returns `null` for a bot without a public profile.
- fix(groups): `groupParticipantsUpdate` results carry `phoneNumber` in LID groups; group notification stubs keep the author's push name.
- fix(communities): `communityMetadata()` and `communityFetchAllParticipating()` read the `<group>` nodes the server answers with.
- fix(newsletter): `newsletterCreate` returns the channel when it has no picture.
- already in elyrine, unchanged: single encryption of retry resends, `markOnlineOnConnect: false`, sound sticker unwrap, `<enc mediatype>` of wrapped media, server thumbnails for channel media.
- feat(username): LID <-> username mapping like `lid-mapping`, ported from elaina-baileys: `signalRepository.usernameMapping` (namespace `username-mapping`, two-way, cached, case-insensitive, validated; a username that moves to another LID releases the old mapping, a deleted username removes both directions). New socket APIs `getLIDForUsername()` and `getUsernameForLID()` (USync fallback when not cached). Mappings are learned from incoming messages (`remoteJidUsername` / `participantUsername`, never from our own `fromMe` messages), MEX notifications, contact sync (`lidContactAction`, contact action) and USync contact/username results. New event `username-mapping.update` with `{ lid, username }` (`username: null` on delete) and `username.update`.
- feat(username): MEX notifications `UsernameSetNotification`, `UsernameDeleteNotification`, `UsernameUpdateNotification` and `AccountSyncUsernameNotification` are parsed (PIN, state, context, hash); our own username is kept in `creds.me.username`. New `Utils/username-notification`.
- not ported: audio duration reader for audio (starforge already computes it), protococktail, and the elaina Rust shim (`@rexxhayanasi/wangcap-id-bridge`: XEdDSA, libsignal curve, WABinary encode). elyrine already runs on `whatsapp-rust-bridge`, so the shim would be a second native dependency for a small gain (the commit itself measures 20.6 -> 18.5 ms per new 1:1 session).
- change(banner): startup banner now uses the Elyra layout in a white palette (white border, silver text) and shows the GitHub repo (`github.com/Lynxcode-id/elyrine-baileys`) and the developer / bug report contact (6281362133135). `ELYRINE_BANNER=0` still hides it.

## 1.3.0 - 2026-12-08

Ports the socket lifecycle from Baileys 7.1.0 / 7.1.1.

- feat(socket): new option `autoConnect` (default `true`, behaviour unchanged). With `autoConnect: false` the socket does not connect on creation and owns its connection: `sock.connect()` (resolves once logged in, rejects with the closing error if no reconnect follows), `sock.disconnect()` (closes, keeps listeners and caches, `connect()` can start again), `sock.destroy()` (releases for good) and `sock.status` (`idle`, `connecting`, `open`, `closing`, `reconnecting`, `closed`, `destroyed`). `sock.end()` keeps its old meaning: close and destroy.
- feat(socket): new option `reconnect` (only with `autoConnect: false`): `true`/omitted uses `defaultReconnectPolicy` (new export), `false` never reconnects, or pass `({ error, statusCode, initiatedBy, attempt, isLoggedIn }) => delayMs | false`. Every connection gets fresh Noise handshake keys.
- feat(socket): `connection.update` `lastDisconnect.initiatedBy` (`'local' | 'server' | 'transport'`) tells who ended the connection.
- feat(socket): new `registerConnectionEndHandler()` for per-connection cleanup (pending acks, media host, app-state sync progress, pairing code, active-receipts flag). `registerSocketEndHandler()` still runs once, on destroy.
- fix(socket): `sock.user` stays live in every layer (it was copied once by the object spreads of the upper layers).
- fix(socket): a frame that cannot be decrypted now ends the connection instead of leaving an unhandled rejection.
- fix(chats): app-state sync work started on a connection that has since closed no longer moves the new connection to `Online`.
- lifecycle diuji dengan WebSocket palsu (reconnect dengan policy, disconnect, connect lagi, destroy, `autoConnect` default).
- not ported: `useSqliteAuthState` / `migrateAuthState`, `SignalKeyStore` `list`/`clear`, `keys.transactWith`, and the protococktail proto data.

## 1.2.9 - 2026-12-08

Ports HD dual uploads and the channel (newsletter) sending improvements from Baileys 7.1.1.

- feat(hd): `sendMessage(jid, { image | video, association: { type, parent } })`. `type` is `'HD'` (picks HD image or video copy from the content), or any name in `messageAssociationTypes` (`HD_IMAGE_DUAL_UPLOAD`, `HD_VIDEO_DUAL_UPLOAD`, `HEVC_VIDEO_DUAL_UPLOAD`, `MEDIA_POLL`, ...). `parent` is the key of the standard-quality message (or `{ key }`). The child waits for the parent's server ack before it is sent. HD images are wrapped in `associatedChildMessage` and get `<meta message_association_type="hd_image_dual_upload">`. Media polls are wrapped in `pollCreationOptionImageMessage`. New exports: `messageAssociationTypes`, `WAMessageAssociationType`.
- feat(channel): channel posts follow WhatsApp Web: one merged `<meta>` node (`polltype`, `contenttype`, `message_association_type`, `is_wamo_sub`), `<plaintext mediatype>` only for media, and `media_id` taken from the upload handle. New option `newsletterSubscriberOnly: true` marks a post subscriber-only.
- feat(channel): editing (`edit`) and deleting (`delete`) a channel post reuse the original post id with `edit="3"` / `edit="8"` and wait for our own ack, like WhatsApp Web. Passing the post's `server_id` is no longer needed.
- feat(channel): the server's ack is tracked. `key.server_id` is filled in on the returned message and a `messages.update` with `SERVER_ACK` is emitted.
- change: ack tracking now covers regular sends too (timers are unref'd, entries are dropped after about 2x `defaultQueryTimeoutMs` and on disconnect).
- exports: `registerNewsletterMediaHandle`, `isSameNewsletterUpload`, `newsletterMediaHandles` (Utils).
- not ported: the `server_id` pre-check Baileys does before a channel delete.

## 1.2.8 - 2026-12-07

Ports the parts of Baileys 7.1.0 / 7.1.1 that fit Elyrine's architecture.

- fix(socket): a query that times out now throws a 408 (`DisconnectReason.timedOut`) instead of `waitForMessage` resolving `undefined`. Waiting twice on the same message id throws a 409 right away, so one waiter can no longer steal the other's response. `sock.waitForMessage()` callers must now catch.
- fix(auth): `useMultiFileAuthState` keeps the previous `creds.json` as `creds.json.bak` on every save and recovers from it when the main file is torn. If `creds.json` is corrupt and there is no usable backup, it now throws the new `AuthFileCorruptError` (exported, with `.path` and `.cause`) instead of renaming the file to `.corrupt` and starting with fresh creds, which silently logged the device out. A damaged key file still resolves to "not found" and is re-created.
- fix(ws): a non-101 websocket upgrade response now aborts the connection (`error` + `close`) instead of leaving the socket stuck in CONNECTING. `unexpected-response` is no longer forwarded by the `ws` client.
- fix(calls): call metadata (`isVideo`, `isGroup`, `callerPn`, `groupJid`) is kept after a `timeout`, so a `terminate` that follows it is still complete. It is dropped on `reject`, `accept` and `terminate`, and by TTL.
- fix(newsletter-status): a status send whose `sendNode` fails first no longer leaves an unhandled rejection when the response wait times out later.
- feat: animated startup banner (faded blue wave, fade-in, boxed layout, auto-fits narrow terminals like Termux). `ELYRINE_BANNER=0` disables it, `ELYRINE_BANNER=static` skips the animation.
- not ported (different architecture, needs its own work): `useSqliteAuthState` / `migrateAuthState`, `SignalKeyStore` `list`/`clear`, `keys.transactWith`, the `autoConnect: false` lifecycle (see 1.3.0), and the protococktail proto data (channel edits/deletes and HD dual uploads: see 1.2.9). Those 7.1.x changes are built on `baileys-core` and `protococktail`, which Elyrine does not use.

- feat: animated startup banner (faded blue wave, fade-in, boxed layout, auto-fits narrow terminals like Termux). `ELYRINE_BANNER=0` disables it, `ELYRINE_BANNER=static` skips the animation.

## 1.2.1 - 2026-12-06

- security: port the Baileys 7.0.2 security release (GHSA-xq6x-f65q-gm4j, GHSA-mchp-4q3r-rw7m, GHSA-mpch-h3qj-2v56, GHSA-j837-5w38-8ccf, GHSA-cwvh-p3gm-x27q, GHSA-6v5f-rv4q-qmqr).
- security: the Noise handshake now verifies the full server certificate chain (root, intermediate, leaf) and that the leaf key is the server static key. New `noiseCertificateRoot: { publicKey, serial? }` socket option for mock/test servers, and exported `verifyNoiseCertificateChain()`.
- security: media downloads. `directPath` must start with a single `/`; a message `url` is used only when it is an https `*.whatsapp.net` media host (otherwise the default host is used); redirects are followed only over https to the same host or a WhatsApp media host, at most 5 hops (`Media redirect is not allowed`); `Authorization`, `Cookie` and `Proxy-Authorization` are not sent to another host; use the `host` option for your own host.
- security: full media downloads check the media MAC (`Media MAC mismatch`, `Media file is truncated or malformed`). Range downloads cannot be checked. Decrypted data streams before the MAC is checked, so treat a stream as untrusted until it ends without error (`downloadMediaMessage(..., 'buffer')` already does).
- fix: a connection dropped mid-download now emits an error on the returned stream instead of crashing the process.
- security: link previews. The address is checked again when the socket connects (DNS rebinding) and on every redirect (5 hops max), with a complete loopback/private/link-local/NAT64/multicast range list. The built-in scraper now goes through the same guard (it followed redirects unchecked before). Custom `fetchOpts.headers` are sent only to the origin the preview was requested for; other origins (redirects, thumbnails) get only `accept`, `accept-language`, `accept-encoding`, `user-agent`, `cache-control` and `pragma`.
- security: a retry receipt (and ack/phash resend) is answered only with a message this device sent itself (`key.fromMe`). If your `getMessage` also returns received messages, filter on `key.fromMe`.
- fix: an error in one stanza handler (sync or async) is logged and no longer stops the socket; the same stanza still reaches its other handlers. A frame that cannot be decoded still ends the connection.
- security: `useMultiFileAuthState` writes key ids containing `/` or `\` as `__` (and `:` as `-`), so every file stays inside the auth folder.
- chore: WAProto update (from Elaina Baileys): `Message.audioStickerPackMessage` (field 142), `Message.AudioMessage.caption`, `Message.PollCreationMessage.shuffleOptions`, `Message.SendPaymentMessage.gift`, `MsgOpaqueData.reportingTokenContentInfo`, `StatusAttribution.StatusTemplate.isAiGenerated` / `categoryId`, `StickerMetadata.audio`, `SyncActionValue.StickerAction.audio`, `SyncActionValue.UnarchiveChatsSetting.unarchiveChannels`; new types `ReportingTokenContentInfo` (`content`, `version`), `PaymentGift` (`version`, `look`, `design`, `seed`, `occasion`) and `StickerAudio` (`url`, `mimetype`, `fileSha256`, `fileLength`, `seconds`, `mediaKey`, `fileEncSha256`, `directPath`, `mediaKeyTimestamp`, `waveform`). Added on top of the existing Elyrine WAProto, so its other types are untouched.
- note: Baileys 7.0.2 also requires libsignal 6.0.1. Elyrine uses `whatsapp-rust-bridge` for Signal, so there is no libsignal dependency to bump here.

## 1.1.5 - 2026-11-24

- chore: update socket version to `2.3000.1056029132`.
- feat: `sock.onWhatsAppUsername()` and `sock.getUsernames()` (username lookup via USync)
- feat: pairing code guard: a second `requestPairingCode()` is rejected while one is pending, new `sock.cancelPairingCode()`, `pairingCodeTimeoutMs` option, phone number validation, and the server must confirm the registration.
- feat: retryable nacks (408/429/500/503) resend the message up to `maxAckRetryCount` times (`ackRetryDelayMs` backoff) using a short-lived outbound cache, falling back to `getMessage`.

## 1.0.0 - 2026-11-14 (Elyrine Baileys)

- feat: fork `@itsliaaa/baileys` 0.5.6 as `elyrine-baileys`.
- feat: new link preview engine with adaptive thumbnails that keep the source aspect ratio; HQ previews upload the original resolution (now default).
- feat: `sock.sendLinkPreview()` for chats, groups, status and channels.
- feat: SSRF guard for every link preview request and redirect hop; optional `link-preview-js` support.
- feat: merge from Elaina Baileys: MessageBuilder (`MB`), VoIP, Postgres/MySQL/Mongo/Redis/NekoDB auth, TTL cache, modern messages, newsletter status, voice recognition, native-flow helpers, optional AnchorGuard.
- feat: merge from Axleys: `albumParentKey`.
- chore: rename identity (package, repository, constants, sticker pack defaults); credits preserved.

## 0.5.6 - 2026-11-14

- fix: don't build downloads on the `a.whatsapp.net` placeholder host.
- fix: encrypt a retry resend once, also for groups.
- chore: update WAProto and socket version to `2.3000.1054623785`.

## 0.5.5 - 2026-11-13

- chore: update WAProto and socket version to `2.3000.1054357583`.

## 0.5.4 - 2026-11-12

- chore: update WAProto and socket version to `2.3000.1054241206`.

## 0.5.3 - 2026-11-11

- fix: treat offline zero node as online.
- fix: include the WebSocket close code and reason in the connection closed error.
- fix: do not announce presence on a partial `creds.update`.
- chore: update WAProto and socket version to `2.3000.1053984976`.

## 0.5.2 - 2026-11-10

- fix: add the missing `payment_key_info` stanza attributes when sending `buttons` with `interactiveMessage`.
- fix: only record `sender-key-memory` for devices that received an SKDM.
- fix: do not send retry receipts for undecryptable `fromMe` messages.
- fix: add view once meta tag when sending view once messages.
- chore: update WAProto to `2.3000.1053755068`.
- chore: update default socket version to `2.3000.1053853618`.

## 0.5.1 - 2026-11-06

- fix: fix a typo in `prepareWAMessageMedia()` affecting MIME type detection.

## 0.5.0 - 2026-11-06

- feat: add the missing `genai_sticker` media type when sending `stickerMessage` with the `isAiSticker` attribute.
- feat: automatically detect the MIME type when `mimetype` is empty in the media payload.
- feat: include additional metadata when sending media to newsletters.
- chore: reduce the use of protobuf `.create()` and `.fromObject()` methods when sending messages.
- fix: sticker pack metadata could not be accessed when sending sticker pack messages to newsletter, preventing stickers from being downloaded.
- chore: update WAProto to `2.3000.1053278567`.
- chore: update default socket version to `2.3000.1053373443`.

## 0.4.4 - 2026-11-04

- fix: correctly detect the exact media type in `prepareWAMessageMedia()`.
- chore: update WAProto to `2.3000.1052812464`.
- chore: update default socket version to `2.3000.1052983891`.

## 0.4.3 - 2026-11-01

- chore: update WAProto and socket version to `2.3000.1052238679`.
- fix: prevent `form_message` send failures.
- fix: prevent errors when marking messages as successful in `messageRetryManager`.
- chore: add the missing `server_transcode` parameter to newsletter media uploads.
- chore: expand media upload path and HKDF key mappings.
- chore: add `isBoom` for `HttpError`.
- feat: add debounced phash mismatch recovery on bad ACK.

## 0.4.2 - 2026-10-27

- refactor: Refactor `useMultiFileAuthState()`, `useSingleFileAuthState()`, and `useSqliteAuthState()`.
- chore: Add the `form_message` node attribute when sending A2UI forms via `interactiveMessage`.

## 0.4.1 - 2026-10-26

- refactor: reduce transitive dependencies from 13 to just 2.
- refactor: migrate signal transport to a Rust-based WASM implementation.
- refactor: make `ws` optional for Node.js 22 and above. For older Node.js versions, `ws` must be installed manually.
- chore: reintroduce `printQRInTerminal` in `makeWASocket()`.
- fix: resolve `peerDependencies` conflicts.
- fix: ACK `<status>` stanzas.
- fix: release the per-socket `AsyncLocalStorage` on socket end.
- fix: pairing code broken by missing notification stage check and wrong nonce value.
- fix: avoid QR regression in `validateConnection` check.
- ... I forgot the rest.