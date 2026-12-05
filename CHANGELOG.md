# Changelog

## Unreleased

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
- feat: merge from Axleys: `newsletterCanPostStatus()`, `albumParentKey`.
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