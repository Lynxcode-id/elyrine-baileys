# 🍃 elyrine-baileys

[![Elyrine Baileys](https://raw.githubusercontent.com/Lynxcode-id/picture/main/1794670680452.jpeg)](https://github.com/Lynxcode-id/elyrine-baileys)

<p align="center">
   <b>Baileys v7 fork yang dirancang khusus untuk bot Elyrine.</b><br>
   Custom-built for the Elyrine bot script: adaptive-ratio link preview, interactive builders, VoIP, extra auth stores, and everything from the Lia / Elaina / Axleys lineage in one package.
   <br><br>
   <img src="https://img.shields.io/badge/version-1.9.9-ff69b4?style=for-the-badge"/>
   <img src="https://img.shields.io/badge/license-MIT-blue?style=for-the-badge"/>
   <img src="https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&labelColor=green&logoColor=white&style=for-the-badge"/>
   <img src="https://img.shields.io/badge/ESM-only?logo=javascript&labelColor=yellow&logoColor=black&style=for-the-badge"/>
</p>

> [!IMPORTANT]
> **Elyrine Baileys is NOT the original Baileys.** Full credit belongs to [WhiskeySockets/Baileys](https://github.com/WhiskeySockets/Baileys) and to every fork it builds on (see [Credits](#-credits)).
> Forking is fine. Removing attribution, contributor credits or modification history is not. Read [NOTICE.md](NOTICE.md).

| | |
|---|---|
| **Developer** | Lynx Decode (real name: Arman Maulana) |
| **Community** | Elyra Labs |
| **Repository** | https://github.com/Lynxcode-id/elyrine-baileys |
| **Version** | 1.9.9 |
| **Runtime** | Node.js >= 20 (ESM) |

## 📋 Contents
- [Why Elyrine Baileys](#-why-elyrine-baileys)
- [What is merged from where](#-what-is-merged-from-where)
- [Installation](#-installation-quick)
- [Link Preview (adaptive ratio)](#-link-preview-adaptive-ratio)
- [Merged modules](#-merged-modules)
- [Core documentation](#-core-documentation-from-itsliaaabaileys)
- [1.5.0 – 1.6.0 additions](#150--160-additions-baileys-722-and-723)
- [1.7.0 additions](#170-additions-baileys-724)
- [1.8.0 additions](#180-additions-baileys-730)
- [1.8.1 additions](#181-additions-rest-of-baileys-730)
- [1.9.0 additions](#190-additions-baileys-voip-engine)
- [1.9.2 additions](#192-additions-elaina-baileys-151)
- [1.9.3 additions](#193-additions-debug-mode)
- [1.9.5 security fixes](#195-security-fixes)
- [Shared group history](#shared-group-history)
- [Copy-code buttons and offer cards](#copy-code-buttons-and-offer-cards)
- [Forms, private relay, dan rich HTML](#forms-private-relay-dan-rich-html)
- [Credits](#-credits)
- [Apology to the elaina-baileys developer](#-apology-to-the-elaina-baileys-developer)

## 💡 Why Elyrine Baileys
This build is customised for the **Elyrine bot** script. It keeps the lightweight Baileys v7 base of `itsliaaa/baileys`, then adds the missing pieces from `elaina-baileys` and `axleys`, and a new link preview engine that never distorts thumbnails.

- 🖼️ Link preview thumbnails keep the **original aspect ratio** (16:9 stays 16:9, 1:1 stays 1:1, 9:16 stays 9:16) and the HQ image is sent at its **real resolution**.
- 📣 `sendLinkPreview()` works for chats, groups, status and channels (swch).
- 🧱 NIXCODE MessageBuilder (`Button`, `ButtonV2`, `Carousel`, `AIRich`, `Toolkit`) included.
- 📞 VoIP calling stack and extra auth stores.
- 🚫 No obfuscation, no auto-follow channel behaviour.

## 🔀 What is merged from where
| Source | What Elyrine takes |
|---|---|
| [itsliaaa/baileys](https://github.com/itsliaaa/baileys) 0.5.6 | Base: Baileys v7, albums, interactive/rich messages, sticker pack, newsletter media fix, Rust-WASM signal, in-memory store |
| [elaina-baileys](https://github.com/rexxzyid/elaina-baileys) (`@rexxhayanasidev/elaina-baileys`) 1.5.0 | MessageBuilder, VoIP + WASM assets, Postgres/MySQL/Mongo/Redis/NekoDB auth, TTL cache, modern messages, voice recognition, native-flow checks, AnchorGuard hook |
| axleys 1.5.8 | `albumParentKey` (the rest already existed in the base) |
| Elyrine (new) | Adaptive link preview engine, `sendLinkPreview()`, SSRF guard, HQ-by-default previews |

> [!NOTE]
> Some Elaina helpers are exported as standalone utilities and are **not** hooked into `sendMessage` keys yet: split payment, status stickers, social link preview metadata, html-app, username, sender-key-memory, group-metadata-cache, scheduled-message.

## 📥 Installation (quick)
```bash
npm i github:Lynxcode-id/elyrine-baileys
# recommended optional peers
npm i sharp link-preview-js
```
```js
import { makeWASocket, useMultiFileAuthState } from 'elyrine-baileys'
```
Full connect/auth/store guide is in the [core documentation](#-core-documentation-from-itsliaaabaileys) below.

## 🔗 Link Preview (adaptive ratio)

### Automatic
Any text containing a URL gets a preview automatically:
```js
await sock.sendMessage(jid, { text: 'Check https://github.com/Lynxcode-id/elyrine-baileys' })
```

### `sendLinkPreview`
```js
// 1. just a URL (title/description/image are scraped)
await sock.sendLinkPreview(jid, 'https://example.com/article')

// 2. fully custom
await sock.sendLinkPreview(jid, {
   text: 'Read this 👇',
   url: 'https://example.com',
   title: 'Elyrine',
   description: 'Bot by Elyra Labs',
   thumbnail: 'https://example.com/cover.jpg', // Buffer | URL | file path
   favicon: './icon.png',
   mentions: ['628xxx@s.whatsapp.net']
})

// 3. channel (swch) – inline thumbnail, same API
await sock.sendLinkPreview('1203630xxxxxxxx@newsletter', 'https://example.com')
```

| Option | Description |
|---|---|
| `url` / `text` | URL to preview. If `text` has no URL, `url` is appended |
| `title`, `description` | Override scraped values |
| `thumbnail`, `favicon` | `Buffer`, `http(s)` URL or local path |
| `thumbnailSize` | Longest side of the inline JPEG (default `192`, `320` for channels) |
| `highQuality` | Upload original image in full resolution (default `true`, not for channels) |
| `strict` | Throw instead of falling back to plain text when no preview is found |
| `timeout`, `headers` | Request options |
| other keys | Passed to `sendMessage` (e.g. `mentions`) |

### How the thumbnail is sized
| Source image | Inline thumbnail | Notes |
|---|---|---|
| 1280×720 (16:9) | 192×108 | ratio kept |
| 500×500 (1:1) | 192×192 | ratio kept |
| 720×1280 (9:16) | 108×192 | ratio kept |
| 1200×630 (1.91:1) | 192×100 | ratio kept |

Images are never cropped, stretched or upscaled. With HQ enabled the untouched original is uploaded and `width`/`height` are set to its real size.

### Helpers
`buildLinkPreview`, `fetchLinkMetadata`, `makeAdaptiveThumbnail`, `probeImageSize`, `classifyAspectRatio`, `assertPublicUrl` are exported from the package.

### Security
Every request (and redirect hop) is resolved and rejected if it points to localhost, private, link-local or cloud-metadata addresses. With `link-preview-js` installed, only same-site redirects are followed.

## 🧩 Merged modules

### MessageBuilder
```js
import { MB } from 'elyrine-baileys'

await new MB.Button(sock)
   .setTitle('Elyrine Menu')
   .setBody('Pilih salah satu.')
   .addReply('Ping', 'ping')
   .addUrl('Website', 'https://github.com/Lynxcode-id/elyrine-baileys')
   .addCopy('Salin', 'ELYRINE')
   .send(jid)
```
`MB.ButtonV2`, `MB.Carousel` (cards from `Button.toCard()`), `MB.AIRich`, `MB.Toolkit` and `MB.checkNativeFlowButtons()` are available. Keep every native-flow button the same kind as the first one.

### Auth stores
```js
import { usePostgresAuthState, useMySQLAuthState, useMongoAuthState, useRedisAuthState, useNekoDBAuth } from 'elyrine-baileys'
const { state, saveCreds } = await usePostgresAuthState({ /* pg options */ })
```
Install the matching driver (`pg`, `mysql2`, `mongodb`, `ioredis`, `@nekodb/client`) yourself.

### VoIP
```js
import { makeVoipClient } from 'elyrine-baileys'
const voip = await makeVoipClient(sock)
```
Needs `@roamhq/wrtc`. Audio/video feeders: `AudioFeeder`, `VideoFeeder`.

### Misc
- `albumParentKey` in a media message attaches it to an existing album.
- `AnchorGuard: true` in `makeWASocket` config enables the optional anti-crash guard (package must be installed).
- `TTLCache`, `nativeFlowButtonsViolateConstraints`, voice-recognition binding.

## 🛡️ Humanizer, Anti-Delete and extra USync (from Elyra)

```js
import { sendHumanized, MessageStore, createMessageStoreHandler, createAntiDeleteHandler } from 'elyrine-baileys'

// 1) Humanized sending: typing presence + a delay sized by the text, queued per chat so messages keep their order
await sendHumanized(sock, jid, { text: 'hello there' }, { wpm: 200, minDelayMs: 900, maxDelayMs: 12000, jitter: 0.25 })

// 2) Anti-delete: keep recent messages, get the original back when someone revokes it
const store = new MessageStore({ maxMessagesPerChat: 1000, ttl: 24 * 60 * 60 * 1000 })
sock.ev.on('messages.upsert', createMessageStoreHandler(store))
sock.ev.on('messages.update', createAntiDeleteHandler(store, info => {
    console.log('deleted by', info.deletedBy, info.originalMessage)
}))

// 3) Extra USync protocols
import { USyncQuery, USyncUser } from 'elyrine-baileys'
const query = new USyncQuery().withBusinessProtocol().withPictureProtocol('image')
query.withUser(new USyncUser().withId('628xxxxxxxx@s.whatsapp.net'))
const result = await sock.executeUSyncQuery(query)
```

- `sendHumanized(sock, jid, content, options?, sendOptions?)`: `typing: false` skips presence, `queue: false` skips the per-chat queue.
- `MessageStore` keeps messages in memory only (default 24h, 1000 per chat); `getDeletedMessage`, `getDeletedMessagesByChat`, `getStats` and `clear` are available.
- New `USyncQuery` methods: `withBusinessProtocol()`, `withPictureProtocol(type)`, `withSidelistProtocol()` and `withFeatureProtocol(features)`; new `USyncUser` fields: `withPictureId`, `withVerifiedNameSerial`, `withBusinessProfileTag`, `withSidelistDelete`. The side list of a result is returned in `result.sideList`.

## 📚 Core documentation (from itsliaaa/baileys)
The sections below are the original documentation, kept in full and adapted to the `elyrine-baileys` name.

<details>
<summary>Core API index</summary>

- [📋 Table of Contents](#-table-of-contents)
- [✨ Highlights](#-highlights)
- [🛠️ Internal Adjustments](#%EF%B8%8F-internal-adjustments)
- [📨 Messages Handling & Compatibility](#-highlights)
- [🧩 Additional Message Options](#-additional-message-options)
- [📥 Installation](#-installation)
   - [🧩 Import (ESM & CJS)](#-import-esm--cjs)
- [🌐 Connect to WhatsApp (Quick Step)](#-connect-to-whatsapp-quick-step)
   - [🔐 Auth State](#-auth-state)
- [🗄️ Implementing Data Store](#%EF%B8%8F-implementing-data-store)
- [🪪 WhatsApp IDs Explain](#-whatsapp-ids-explain)
- [✉️ Sending Messages](#%EF%B8%8F-sending-messages)
   - [🔠 Text](#-text)
   - [🔔 Mention](#-mention)
   - [😁 Reaction](#-reaction)
   - [📌 Pin Message](#-pin-message)
   - [🔖 Keep Chat](#-keep-chat)
   - [➡️ Forward Message](#%EF%B8%8F-forward-message)
   - [👤 Contact](#-contact)
   - [📍 Location](#-location)
   - [🗓️ Event](#%EF%B8%8F-event)
   - [👥 Group Invite](#-group-invite)
   - [🛍️ Product](#%EF%B8%8F-product)
   - [📊 Poll](#-poll)
   - [💭 Button Response](#-button-response)
   - [✨ Rich Response](#-rich-response)
   - [🧾 Message with Code Block](#-message-with-code-block)
   - [🌏 Message with Inline Entities](#-message-with-inline-entities)
   - [📋 Message with Table](#-message-with-table)
   - [🎞️ Status Mention](#%EF%B8%8F-status-mention)
- [📁 Sending Media Messages](#-sending-media-messages)
   - [🖼️ Image](#%EF%B8%8F-image)
   - [🎥 Video](#-video)
   - [📃 Sticker](#-sticker)
   - [💽 Audio](#-audio)
   - [🗂️ Document](#%EF%B8%8F-document)
   - [🖼️ Album (Image & Video)](#%EF%B8%8F-album-image--video)
   - [📦 Sticker Pack](#-sticker-pack)
- [👉🏻 Sending Interactive Messages](#-sending-interactive-messages)
   - [🔘 Buttons](#-buttons)
   - [📋 List](#-list)
   - [🗄️ Interactive](#%EF%B8%8F-interactive)
   - [🫙 Hydrated Template](#-hydrated-template)
- [💳 Sending Payment Messages](#-sending-payment-messages)
   - [➕ Invite Payment](#-invite-payment)
   - [🧾 Invoice](#-invoice)
   - [🛍️ Order](#%EF%B8%8F-order)
   - [💳 Request Payment](#-request-payment)
- [👁️ Other Message Options](#%EF%B8%8F-other-message-options)
   - [🤖 AI Icon](#-ai-icon)
   - [🕒 Ephemeral](#-ephemeral)
   - [📰 External Ad Reply](#-external-ad-reply)
   - [🧑‍🧑‍🧒 Group Status](#%E2%80%8D%E2%80%8D-group-status)
   - [🐱 Lottie Sticker](#-lottie-sticker)
   - [🧩 Raw](#-raw)
   - [🏷️ Secure Meta Service Label](#%EF%B8%8F-secure-meta-service-label)
   - [📑 Spoiler](#-spoiler)
   - [👁️ View Once](#%EF%B8%8F-view-once)
   - [👁️ View Once V2](#%EF%B8%8F-view-once-v2)
   - [👁️ View Once V2 Extension](#%EF%B8%8F-view-once-v2-extension)
- [♻️ Modify Messages](#%EF%B8%8F-modify-messages)
   - [🗑️ Delete Messages](#%EF%B8%8F-delete-messages)
   - [✏️ Edit Messages](#%EF%B8%8F-edit-messages)
- [🧰 Additional Contents](#-additional-contents)
   - [🏷️ Find User ID (JID|PN/LID)](#%EF%B8%8F-find-user-id-jidpnlid)
   - [🔑 Request Custom Pairing Code](#-request-custom-pairing-code)
   - [🖼️ Image Processing](#%EF%B8%8F-image-processing)
   - [📣 Newsletter Management](#-newsletter-management)
   - [👥 Group Management](#-group-management)
   - [👥 Community Management](#-community-management)
   - [👤 Profile Management](#-profile-management)
   - [🛒 Business Management](#-business-management)
   - [🔐 Privacy Management](#-privacy-management)
   - [📡 Events](#-events)
- [🚀 Try the Bot](#-try-the-bot)
- [📦 Fork Base](#-fork-base)
- [📣 Credits](#-credits)


</details>

### ✨ Highlights

This fork designed for production use with a focus on clarity and safety:

- 🚫 No obfuscation. Easy to read and audit.
- 🚫 No auto-follow channel (newsletter) behavior.

### 🛠️ Internal Adjustments
- 🖼️ Fixed an issue where media could not be sent to newsletters due to an upstream issue.
- 📁 Reintroduced [`makeInMemoryStore`](#%EF%B8%8F-implementing-data-store) with a minimal ESM adaptation and small adjustments for Baileys v7.
- 📦 Switched FFmpeg execution from `exec` to `spawn` for safer process handling.
- 🗃️ Added [`@napi-rs/image`](https://www.npmjs.com/package/@napi-rs/image) as a supported image processing backend in [`getImageProcessingLibrary()`](#%EF%B8%8F-image-processing), offering a balance between performance and compatibility.
- ◻️ Reintroduced `printQRInTerminal` in `makeWASocket()`.
- 📡 Migrated signal transport to a Rust-based WASM.
- 🌱 Reduced transitive dependencies from 13 to just 2 with optional peer integrations.

### 📨 Messages Handling & Compatibility
- 📩 Expanded messages support for:
   - 🖼️ [Album Message](#%EF%B8%8F-album-image--video)
   - 👤 [Group Status Message](#%E2%80%8D%E2%80%8D-group-status)
   - 👉🏻 [Interactive Message](#-sending-interactive-messages) (buttons, lists, native flows, templates, carousels).
   - 🎞️ [Status Mention Message](#%EF%B8%8F-status-mention)
   - 📦 [Sticker Pack Message](#-sticker-pack)
   - ✨ [Rich Response Message](#-rich-response)
   - 🧾 [Message with Code Blocks](#-message-with-code-block)
   - [🌏 Message with Inline Entities](#-message-with-inline-entities)
   - 📋 [Message with Table](#-message-with-table)
   - 💳 [Payment-related Message](#-sending-payment-messages) (payment requests, invites, orders, invoices).
- 📰 Simplified sending messages with ad thumbnail using [`externalAdReply`](#-external-ad-reply), without requiring manual `contextInfo`.
- 💭 Added support for quoting messages inside channel (newsletter).
- 🎀 Added support for [custom button icon](#%EF%B8%8F-interactive).

### 🧩 Additional Message Options
- 👁️ Added optional boolean flags for message handling:  
   - 🤖 [`ai`](#-ai-icon) - AI icon on message
   - 📣 [`mentionAll`](#-mention) - Mention all group participants without requiring their JIDs in `mentions` or `mentionedJid`
   - 🔧 [`ephemeral`](#-ephemeral), [`groupStatus`](#%E2%80%8D%E2%80%8D-group-status), [`isLottie`](#-lottie-sticker), [`spoiler`](#-spoiler), [`viewOnce`](#%EF%B8%8F-view-once), [`viewOnceV2`](#%EF%B8%8F-view-once-v2), [`viewOnceV2Extension`](#%EF%B8%8F-view-once-v2-extension), [`interactiveAsTemplate`](#%EF%B8%8F-interactive) - Message wrappers
   - 🔒 [`secureMetaServiceLabel`](#%EF%B8%8F-secure-meta-service-label) - Secure meta service label on message
   - 📄 [`raw`](#-raw) - Build your message manually **(DO NOT USE FOR EXPLOITATION)**


### 📥 Installation

Choose one of the following methods to install `elyrine-baileys`.

- 📄 Via `package.json`

```json
# NPM
"dependencies": {
   "elyrine-baileys": "latest"
}

# GitHub
"dependencies": {
   "elyrine-baileys": "github:Lynxcode-id/elyrine-baileys"
}
```

- ⌨️ Via terminal

```bash
# NPM
npm i elyrine-baileys@latest

# GitHub
npm i github:Lynxcode-id/elyrine-baileys
```

- 🔗 Peer Dependencies
  - One of `@napi-rs/image@^1.12.0`, `jimp@^1.6.0`, or `sharp@>=0.33.0` is required for thumbnail generation and other image processing operations.
  - `better-sqlite3@>=11.0.0` is required for `useSqliteAuthState` when using Node.js versions below `22.13`.
  - `qr@>=0.5.0` is required for `printQRInTerminal`.
  - `ws@^8.13.0` is required when using Node.js versions below `22.0`.

- ⚙️ System Dependencies
  - `ffmpeg` is required for video thumbnail extraction, audio waveform generation, and other media processing operations.
  - `ffprobe` is required for media metadata inspection (MediaInfo).

#### 🧩 Import (ESM & CJS)

```javascript
// --- ESM
import { makeWASocket } from 'elyrine-baileys'

// --- CJS (tested and working on Node.js 24 ✅)
const { makeWASocket } = require('elyrine-baileys')
```

### 🌐 Connect to WhatsApp (Quick Step)

```javascript
import { makeWASocket, delay, DisconnectReason, useMultiFileAuthState } from 'elyrine-baileys'

// --- Connect with pairing code
const myPhoneNumber = '6288888888888'

const connectToWhatsApp = async () => {
   const { state, saveCreds } = await useMultiFileAuthState('session')
    
   const sock = makeWASocket({
      // Optional, "qr" must be installed
      printQRInTerminal: true,

      auth: state
   })

   sock.ev.on('creds.update', saveCreds)

   sock.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect, qr } = update
      if (qr && !sock.authState.creds.registered) {
         await delay(1500)
         const code = await sock.requestPairingCode(myPhoneNumber)
         console.log('🔗 Pairing code', ':', code)
      }
      else if (connection === 'close') {
         const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut
         console.log('⚠️ Connection closed because', lastDisconnect.error, ', reconnecting ', shouldReconnect)
         if (shouldReconnect) {
            connectToWhatsApp()
         }
      }
      else if (connection === 'open') {
         console.log('✅ Successfully connected to WhatsApp')
      }
   })

   sock.ev.on('messages.upsert', async ({ messages }) => {
      for (const message of messages) {
         if (!message.message) continue

         console.log('🔔 Got new message', ':', message)
         await sock.sendMessage(message.key.remoteJid, {
            text: '👋🏻 Hello world'
         })
      }
   })
}

connectToWhatsApp()
```

#### 🖥️ Browser identity (`Browsers`)

```javascript
import { makeWASocket, Browsers } from 'elyrine-baileys'

makeWASocket({ auth: state, browser: Browsers.appropriate('Chrome') }) // picks the OS of the machine the bot runs on
makeWASocket({ auth: state, browser: Browsers.android('Chrome') })     // ['Android', 'Chrome', '14.0.0'], Android login path
```

- `Browsers.appropriate(name)`: `Mac OS` on macOS, `Windows` on Windows, `Android` on Termux, `Ubuntu` on Linux, with the real OS release as the version. Because Termux gives `Android`, it takes the Android path on its own.
- The Android path (login `Platform.ANDROID`, no `webInfo`, companion platform `ANDROID_PHONE`) is used whenever the OS or the browser name is Android. It is experimental and logs a warning.
- Names and versions are validated; anything invalid falls back to a safe tuple instead of throwing. `isAndroidBrowser()` and `sanitizeBrowser()` are exported.

#### 🖼️ Media variants

`getMediaVariants(messages)` groups an SD message with its HD, HEVC or motion-photo child (via `messageAssociation`) and `getMediaVariant(message, messages, { quality })` returns the one you want (`'best'`, `'hd'`, `'hevc'`, `'motion'`, `'sd'`).

#### ♻️ Socket lifecycle (`autoConnect: false`)

By default (`autoConnect: true`) nothing changes: the socket connects at once and is destroyed when the connection ends, so you create a new one to reconnect. With `autoConnect: false` the socket owns its connection and reconnects by itself:

```javascript
const sock = makeWASocket({ auth: state, autoConnect: false })
sock.ev.on('creds.update', saveCreds)

await sock.connect()    // resolves when logged in, rejects if it closes and no reconnect follows
sock.status             // 'idle' | 'connecting' | 'open' | 'closing' | 'reconnecting' | 'closed' | 'destroyed'

await sock.disconnect() // close, keep the socket (listeners, caches); connect() starts again
await sock.destroy()    // release for good
```

- `reconnect` (only with `autoConnect: false`): `true`/omitted = `defaultReconnectPolicy` (515 reconnects at once, logged out / forbidden / replaced / multi-device mismatch stop, not paired yet stops, otherwise 1 s, 2 s, 4 s ... 30 s backoff with jitter), `false` = never, or a function `({ error, statusCode, initiatedBy, attempt, isLoggedIn }) => delayMs | false`.
- `connection.update` with `connection: 'close'` fires on every close and its `lastDisconnect.initiatedBy` is `'local' | 'server' | 'transport'`.
- `sock.end()` still destroys the socket, as before.

#### 🔐 Auth State

```javascript
import {
   useMultiFileAuthState,
   useSingleFileAuthState,
   useSqliteAuthState
} from 'elyrine-baileys'
```

- 🗒️ `useMultiFileAuthState(folder?: string)`
   Stores authentication credentials and keys in separate JSON files within a directory. Suitable for users who prefer the traditional multi-file storage approach.

- 📄 `useSingleFileAuthState(fileName?: string)`
   Stores all authentication credentials and keys in a single JSON file for simpler file management.

- 🗄️ `useSqliteAuthState(dbPath?: string, ownedDatabase?: object)`
   Stores authentication credentials and keys in an SQLite database. No external SQLite dependency is required when using Bun or Node.js `>=22.13`. For older Node.js versions, install `better-sqlite3`.

### 🗄️ Implementing Data Store

> [!CAUTION]
> I highly recommend building your own data store, as keeping an entire chat history in memory can lead to excessive RAM usage.

```javascript
import { makeWASocket, makeInMemoryStore, delay, DisconnectReason, useMultiFileAuthState } from 'elyrine-baileys'

const myPhoneNumber = '6288888888888'

// --- Create your store path
const storePath = './store.json'

const connectToWhatsApp = async () => {
   const { state, saveCreds } = await useMultiFileAuthState('session')
    
   const sock = makeWASocket({
      auth: state
   })

   const store = makeInMemoryStore({
      socket: sock
   })

   store.bind(sock.ev)

   sock.ev.on('creds.update', saveCreds)

   sock.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect } = update
      if (connection === 'connecting' && !sock.authState.creds.registered) {
         await delay(1500)
         const code = await sock.requestPairingCode(myPhoneNumber)
         console.log('🔗 Pairing code', ':', code)
      }
      else if (connection === 'close') {
         const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut
         console.log('⚠️ Connection closed because', lastDisconnect.error, ', reconnecting ', shouldReconnect)
         if (shouldReconnect) {
            connectToWhatsApp()
         }
      }
      else if (connection === 'open') {
         console.log('✅ Successfully connected to WhatsApp')
      }
   })

   sock.ev.on('chats.upsert', () => {
      console.log('✉️ Got chats', store.chats.all())
   })

   sock.ev.on('contacts.upsert', () => {
      console.log('👥 Got contacts', Object.values(store.contacts))
   })

   // --- Read store from file
   store.readFromFile(storePath)

   // --- Save store every 3 minutes
   setInterval(() => {
      store.writeToFile(storePath)
   }, 180000)
}

connectToWhatsApp()
```

### 🪪 WhatsApp IDs Explain

`id` is the WhatsApp ID, called `jid` and `lid` too, of the person or group you're sending the message to.
- It must be in the format `[country code][phone number]@s.whatsapp.net`
   - Example for people: `19999999999@s.whatsapp.net` and `12699999999@lid`.
   - For groups, it must be in the format `123456789-123345@g.us`.
- For Meta AI, it's `11111111111@bot`.
- For broadcast lists, it's `[timestamp of creation]@broadcast`.
- For stories, the ID is `status@broadcast`.

### ✉️ Sending Messages

> [!NOTE]
> You can get the `jid` from `message.key.remoteJid` in the first example.

#### 🔠 Text

```javascript
// --- Send a regular text message
sock.sendMessage(jid, {
   text: '👋🏻 Hello'
}, {
   quoted: message
})

// --- Send a text message with a link preview
const urlA = 'https://github.com/Lynxcode-id/elyrine-baileys'

sock.sendMessage(jid, {
   text: urlA + ' 👆🏻 Check it out!',
   linkPreview: {
      'matched-text': urlA,
      title: '🌱 elyrine-baileys',
      description: 'Underrated Baileys Fork',
      previewType: 0, // --- Use 1 for video playback in the link preview
      jpegThumbnail: fs.readFileSync('./path/to/image.jpg')
   }
})

// --- Send a text message with a large link preview and favicon
import { prepareWAMessageMedia } from 'elyrine-baileys'

const urlB = 'https://github.com/Lynxcode-id/elyrine-baileys#readme'

const { imageMessage: image } = await prepareWAMessageMedia({
   image: {
      url: './path/to/image.jpg'
   }
}, {
   upload: sock.waUploadToServer,
   mediaTypeOverride: 'thumbnail-link'
})

// --- Set the thumbnail display size
image.height = 720
image.width = 480

sock.sendMessage(jid, {
   text: urlB + ' 👆🏻 Check it out!',
   linkPreview: {
      'matched-text': urlB,
      title: '🌱 elyrine-baileys',
      description: 'Underrated Baileys Fork',
      previewType: 0,
      jpegThumbnail: fs.readFileSync('./path/to/image.jpg'),
      highQualityThumbnail: image,
      linkPreviewMetadata: {
         linkMediaDuration: 0, // --- Duration in seconds (for video/audio content)
         socialMediaPostType: 1, // --- Enum: 0 = NONE, 1 = REEL, 2 = LIVE_VIDEO, 3 = LONG_VIDEO, 4 = SINGLE_IMAGE, 5 = CAROUSEL
      } // --- Additional metadata for large link preview
   },
   favicon: {
      url: './path/to/tiny-image.ico'
   }
})
```

#### 🔔 Mention

```javascript
// --- Regular mention
sock.sendMessage(jid, {
   text: '👋🏻 Hello @628123456789',
   mentions: ['628123456789@s.whatsapp.net']
}, {
   quoted: message
})

// --- Mention all
sock.sendMessage(jid, {
   text: '👋🏻 Hello @all',
   mentionAll: true
}, {
   quoted: message
})
```

#### 😁 Reaction

```javascript
sock.sendMessage(jid, {
   react: {
      key: message.key,
      text: '✨'
   }
})
```

#### 📌 Pin Message

```javascript
sock.sendMessage(jid, {
   pin: message.key,
   time: 86400, // --- Set the value in seconds: 86400 (1d), 604800 (7d), or 2592000 (30d)
   type: 1 // --- Or 2 to remove
})
```

#### 🔖 Keep Chat

> [!NOTE]
> Keep Chat can only be used in chats or groups with disappearing messages enabled.

```javascript
sock.sendMessage(jid, {
   keep: message.key,
   type: 1 // --- Or 2 to remove
})
```

#### ➡️ Forward Message

```javascript
sock.sendMessage(jid, {
   forward: message,
   force: true // --- Optional
})
```

#### 👤 Contact

```javascript
const vcard = 'BEGIN:VCARD\n'
            + 'VERSION:3.0\n'
            + 'FN:Lynx Decode\n'
            + 'ORG:Waitress;\n'
            + 'TEL;type=CELL;type=VOICE;waid=628123456789:+62 8123 4567 89\n'
            + 'END:VCARD'

sock.sendMessage(jid, {
   contacts: {
      displayName: 'Lynx Decode',
      contacts: [
         { vcard }
      ]
   }
}, {
   quoted: message
})
```

#### 📍 Location

```javascript
sock.sendMessage(jid, {
   location: {
      degreesLatitude: 24.121231,
      degreesLongitude: 55.1121221,
      name: '👋🏻 I am here'
   }
}, {
   quoted: message
})
```

#### 🗓️ Event

```javascript
sock.sendMessage(jid, {
   event: {
      name: '🎶 Meet & Mingle Party',
      description: 'Meet & Mingle Party is a fun, casual gathering to connect, chat, and build new relationships within the community.',
      call: 'audio', // --- Or "video", this field is optional
      startDate: new Date(Date.now() + 3600000),
      endDate: new Date(Date.now() + 28800000),
      isCancelled: false, // --- Optional
      isScheduleCall: false, // --- Optional
      extraGuestsAllowed: false, // --- Optional
      location: {
         name: 'Jakarta',
         degreesLatitude: -6.2,
         degreesLongitude: 106.8
      }
   }
}, {
   quoted: message
})
```

#### 👥 Group Invite

```javascript
const inviteCode = groupUrl
   .split('chat.whatsapp.com/')[1]
   ?.split('?')[0]

const groupJid = '1201111111111@g.us'
const groupName = 'elyrine-baileys'

sock.sendMessage(jid, {
   groupInvite: {
      inviteCode,
      inviteExpiration: Date.now() + 86400000,
      text: '👋🏻 Hello, we invite you to join our group.',
      jid: groupJid,
      subject: groupName,
   }
}, {
   quoted: message
})
```

#### 🛍️ Product

```javascript
import { randomUUID } from 'crypto'

sock.sendMessage(jid, {
   image: {
      url: './path/to/image.jpg'
   },
   body: '👋🏻 Check my product here!',
   footer: 'elyrine-baileys',
   product: {
      currencyCode: 'IDR',
      description: '🛍️ Interesting product!',
      priceAmount1000: 70_000_000,
      productId: randomUUID(),
      productImageCount: 1,
      salePriceAmount1000: 65_000_000,
      signedUrl: 'https://github.com/Lynxcode-id/elyrine-baileys',
      title: '📦 Starseed (Premium)',
      url: 'https://github.com/Lynxcode-id/elyrine-baileys'
   },
   businessOwnerJid: '0@s.whatsapp.net'
})
```

#### 📊 Poll

```javascript
// --- Regular poll message
sock.sendMessage(jid, {
   poll: {
      name: '🔥 Voting time',
      values: ['Yes', 'No'],
      selectableCount: 1,
      toAnnouncementGroup: false,
      endDate: new Date(Date.now() + 28800000), // --- Optional
      hideVoter: false, // --- Optional
      canAddOption: false // --- Optional
   }
}, {
   quoted: message
})

// --- Quiz (only for newsletter)
sock.sendMessage('1211111111111@newsletter', {
   poll: {
      name: '🔥 Quiz',
      values: ['Yes', 'No'],
      correctAnswer: 'Yes',
      pollType: 1
   }
}, {
   quoted: message
})

// --- Poll result
sock.sendMessage(jid, {
   pollResult: {
      name: '📝 Poll Result',
      votes: [{
         name: 'Nice',
         voteCount: 10
      }, {
         name: 'Nah',
         voteCount: 2
      }],
      pollType: 0 // Or 1 for quiz
   }
}, {
   quoted: message
})

// --- Poll update
sock.sendMessage(jid, {
   pollUpdate: {
      metadata: {},
      key: message.key,
      vote: {
         enclv: /* <Buffer> */,
         encPayload: /* <Buffer> */
      }
   }
}, {
   quoted: message
})
```

#### 💭 Button Response

```javascript
// --- Using buttonsResponseMessage
sock.sendMessage(jid, {
   type: 'plain',
   buttonReply: {
      id: '#Menu',
      displayText: '✨ Interesting Menu'
   }
}, {
   quoted: message
})

// --- Using interactiveResponseMessage
sock.sendMessage(jid, {
   flowReply: {
      format: 0,
      text: '💭 Response',
      name: 'menu_options',
      paramsJson: JSON.stringify({
         id: '#Menu',
         description: '✨ Interesting Menu'
      })
   }
}, {
   quoted: message
})

// --- Using listResponseMessage
sock.sendMessage(jid, {
   listReply: {
      title: '📄 See More',
      description: '✨ Interesting Menu',
      id: '#Menu'
   }
}, {
   quoted: message
})

// --- Using templateButtonReplyMessage
sock.sendMessage(jid, {
   type: 'template',
   buttonReply: {
      id: '#Menu',
      displayText: '✨ Interesting Menu',
      index: 1
   }
}, {
   quoted: message
})
```

#### ✨ Rich Response

> [!NOTE]
> `richResponse[]` is a representation of [`submessages[]`](https://baileys.wiki/docs/api/namespaces/proto/interfaces/IAIRichResponseSubMessage) inside `richResponseMessage`.

> [!TIP]
> You can still use the original [`submessages[]`](https://baileys.wiki/docs/api/namespaces/proto/interfaces/IAIRichResponseSubMessage) field directly.
> The code example below is just an implementation using a helper, not a required structure.

```javascript
sock.sendMessage(jid, {
   disclaimerText: 'RAW submessages structure example',
   richResponse: [{
      text: 'Example Usage',
   }, {
      language: 'javascript',
      code: [{
         highlightType: 0,
         codeContent: 'console.log("Hello, World!")'
      }]
   }, {
      text: 'Pretty simple, right?\n'
   }, {
      text: 'Comparison between Node.js, Bun, and Deno',
   }, {
      title: 'Runtime Comparison',
      table: [{
         isHeading: true,
         items: ['', 'Node.js', 'Bun', 'Deno']
      }, {
         isHeading: false,
         items: ['Engine', 'V8 (C++)', 'JavaScriptCore (C++)', 'V8 (C++)']
      }, {
         isHeading: false,
         items: ['Performance', '4/5', '5/5', '4/5']
      }]
   }, {
      text: 'Does this help clarify the differences?'
   }]
})
```

> [!TIP]
> You can easily add syntax highlighting by importing `tokenizeCode` directly from Baileys.

```javascript
import { tokenizeCode } from 'elyrine-baileys'

const language = 'javascript'
const code = 'console.log("Hello, World!")'

sock.sendMessage(jid, {
   disclaimerText: 'Example of tokenizing Code Block',
   richResponse: [{
      text: 'Example Usage',
   }, {
      language,
      code: tokenizeCode(code, language)
   }, {
      text: 'Pretty simple, right?'
   }]
})
```

> 💡 Supported Languages: `css`, `html`, `javascript`, `typescript`, `python`, `golang`, `rust`, `c`, `c#`, `c++`, `bash`, `bat`, `powershell`.

#### 🧾 Message with Code Block

> [!NOTE]
> This feature already includes a built-in tokenizer with `tokenizeCode`.

```javascript
sock.sendMessage(jid, {
   disclaimerText: 'Code Block',
   headerText: '## Example Usage',
   contentText: '---',
   code: 'console.log("Hello, World!")',
   language: 'javascript',
   footerText: 'Pretty simple, right?'
})
```

#### 🌏 Message with Inline Entities

```javascript
sock.sendMessage(jid, {
   disclaimerText: 'Inline Entities',
   headerText: '## Check Out!',
   contentText: '---',
   links: [{
      text: '1. Google',
      title: 'Popular Search Engine',
      url: 'https://www.google.com/'
   }, {
      text: '2. YouTube',
      title: 'Popular Streaming Platform',
      url: 'https://www.youtube.com/'
   }, {
      text: '3. Modded Baileys',
      title: 'Underrated Baileys Fork',
      url: 'https://github.com/Lynxcode-id/elyrine-baileys'
   }],
   footerText: '---'
})
```

#### 📋 Message with Table

```javascript
sock.sendMessage(jid, {
   disclaimerText: 'Table',
   headerText: '## Comparison between Node.js, Bun, and Deno',
   contentText: '---',
   title: 'Runtime Comparison',
   table: [
      ['', 'Node.js', 'Bun', 'Deno'],
      ['Engine', 'V8 (C++)', 'JavaScriptCore (C++)', 'V8 (C++)'],
      ['Performance', '4/5', '5/5', '4/5']
   ],
   noHeading: false, // --- Optional
   footerText: 'Does this help clarify the differences?'
})
```

#### 🎞️ Status Mention

```javascript
sock.sendMessage([jidA, jidB, jidC], {
   text: 'Hello! 👋🏻'
})
```

### 📁 Sending Media Messages

> [!NOTE]
> For media messages, you can pass a `Buffer` directly, or an object with either `{ stream: Readable }` or `{ url: string }` (local file path or HTTP/HTTPS URL).

#### 🖼️ Image

```javascript
sock.sendMessage(jid, {
   image: {
      url: './path/to/image.jpg'
   },
   caption: '🔥 Superb'
}, {
   quoted: message
})
```

#### 🎥 Video

```javascript
sock.sendMessage(jid, {
   video: {
      url: './path/to/video.mp4'
   },
   gifPlayback: false, // --- Set true if you want to send video as GIF
   ptv: false,  // --- Set true if you want to send video as PTV
   caption: '🔥 Superb'
}, {
   quoted: message
})
```

#### 📃 Sticker

```javascript
sock.sendMessage(jid, {
   sticker: {
      url: './path/to/sticker.webp'
   }
}, {
   quoted: message
})
```

#### 💽 Audio

```javascript
sock.sendMessage(jid, {
   audio: {
      url: './path/to/audio.mp3'
   },
   ptt: false // --- Set true if you want to send audio as Voice Note
}, {
   quoted: message
})
```

#### 🗂️ Document

```javascript
sock.sendMessage(jid, {
   document: {
      url: './path/to/document.pdf'
   },
   mimetype: 'application/pdf',
   caption: '✨ My work!'
}, {
   quoted: message
})
```

#### 🖼️ Album (Image & Video)

```javascript
sock.sendMessage(jid, {
   album: [{
      image: {
         url: './path/to/image.jpg'
      },
      caption: '1st image'
   }, {
      video: {
         url: './path/to/video.mp4'
      },
      caption: '1st video'
   }, {
      image: {
         url: './path/to/image.jpg'
      },
      caption: '2nd image'
   }, {
      video: {
         url: './path/to/video.mp4'
      },
      caption: '2nd video'
   }]
}, {
   quoted: message
})
```

#### 📦 Sticker Pack

> [!IMPORTANT]
> If `sharp` or `@napi-rs/image` is not installed, the `cover` and `stickers` must already be in WebP format.

```javascript
sock.sendMessage(jid, {
   cover: {
      url: './path/to/image.webp'
   },
   stickers: [{
      data: {
         url: './path/to/image.webp'
      }
   }, {
      data: {
         url: './path/to/image.webp'
      }
   }, {
      data: {
         url: './path/to/image.webp'
      }
   }],
   name: '📦 My Sticker Pack',
   publisher: '🌟 Lynx Decode',
   description: 'elyrine-baileys'
}, {
   quoted: message
})
```

### 👉🏻 Sending Interactive Messages

#### 🔘 Buttons

```javascript
// --- Regular buttons message
sock.sendMessage(jid, {
   text: '👆🏻 Buttons!',
   footer: 'elyrine-baileys',
   buttons: [{
      text: '👋🏻 SignUp',
      id: '#SignUp'
   }]
}, {
   quoted: message
})

// --- Buttons with Media & Native Flow
sock.sendMessage(jid, {
   image: {
      url: './path/to/image.jpg'
   },
   caption: '👆🏻 Buttons and Native Flow!',
   footer: 'elyrine-baileys',
   buttons: [{
      text: '👋🏻 Rating',
      id: '#Rating'
   }, {
      text: '📋 Select',
      sections: [{
         title: '✨ Section 1',
         rows: [{
            header: '',
            title: '💭 Secret Ingredient',
            description: '',
            id: '#SecretIngredient'
         }]
      }, {
         title: '✨ Section 2',
         highlight_label: '🔥 Popular',
         rows: [{
            header: '',
            title: '🏷️ Coupon',
            description: '',
            id: '#CouponCode'
         }]
      }]
   }]
}, {
   quoted: message
})
```

#### 📋 List

> [!NOTE]
> It only works in private chat (`@s.whatsapp.net`).

```javascript
sock.sendMessage(jid, {
   text: '📋 List!',
   footer: 'elyrine-baileys',
   buttonText: '📋 Select',
   title: '👋🏻 Hello',
   sections: [{
      title: '🚀 Menu 1',
      rows: [{
         title: '✨ AI',
         description: '',
         rowId: '#AI'
      }]
   }, {
      title: '🌱 Menu 2',
      rows: [{
         title: '🔍 Search',
         description: '',
         rowId: '#Search'
      }]
   }]
}, {
   quoted: message
})
```

#### 🗄️ Interactive

```javascript
// --- Native Flow
sock.sendMessage(jid, {
   image: {
      url: './path/to/image.jpg'
   },
   caption: '🗄️️ Interactive!',
   footer: 'elyrine-baileys',
   optionText: '👉🏻 Select Options', // --- Optional, wrap all native flow into a single list
   optionTitle: '📄 Select Options', // --- Optional
   offerText: '🏷️ Newest Coupon!', // --- Optional, add an offer into message
   offerCode: 'elyrine-baileys', // --- Optional
   offerUrl: 'https://github.com/Lynxcode-id/elyrine-baileys', // --- Optional
   offerExpiration: Date.now() + 3_600_000, // --- Optional
   nativeFlow: [{
      text: '👋🏻 Greeting',
      id: '#Greeting',
      icon: 'review' // --- Optional
   }, {
      text: '📞 Call',
      call: '628123456789'
   }, {
      text: '📋 Copy',
      copy: 'elyrine-baileys'
   }, {
      text: '🌐 Source',
      url: 'https://github.com/Lynxcode-id/elyrine-baileys',
      useWebview: true // --- Optional
   }, {
      text: '📋 Select',
      sections: [{
         title: '✨ Section 1',
         rows: [{
            header: '',
            title: '🏷️ Coupon',
            description: '',
            id: '#CouponCode'
         }]
      }, {
         title: '✨ Section 2',
         highlight_label: '🔥 Popular',
         rows: [{
            header: '',
            title: '💭 Secret Ingredient',
            description: '',
            id: '#SecretIngredient'
         }]
      }],
      icon: 'default' // --- Optional
   }],
   interactiveAsTemplate: false, // --- Optional, wrap the interactive message into a template
}, {
   quoted: message
})

// --- Carousel & Native Flow
sock.sendMessage(jid, {
   text: '🗂️ Interactive with Carousel!',
   footer: 'elyrine-baileys',
   cards: [{
      image: {
         url: './path/to/image.jpg'
      },
      caption: '🖼️ Image 1',
      footer: '🏷️️ Pinterest',
      nativeFlow: [{
         text: '🌐 Source',
         url: 'https://github.com/Lynxcode-id/elyrine-baileys',
         useWebview: true
      }]
   }, {
      image: {
         url: './path/to/image.jpg'
      },
      caption: '🖼️ Image 2',
      footer: '🏷️ Pinterest',
      offerText: '🏷️ New Coupon!',
      offerCode: 'elyrine-baileys',
      offerUrl: 'https://github.com/Lynxcode-id/elyrine-baileys',
      offerExpiration: Date.now() + 3_600_000,
      nativeFlow: [{
         text: '🌐 Source',
         url: 'https://github.com/Lynxcode-id/elyrine-baileys'
      }]
   }, {
      image: {
         url: './path/to/image.jpg'
      },
      caption: '🖼️ Image 3',
      footer: '🏷️ Pinterest',
      optionText: '👉🏻 Select Options',
      optionTitle: '👉🏻 Select Options',
      offerText: '🏷️ New Coupon!',
      offerCode: 'elyrine-baileys',
      offerUrl: 'https://github.com/Lynxcode-id/elyrine-baileys',
      offerExpiration: Date.now() + 3_600_000,
      nativeFlow: [{
         text: '🛒 Product',
         id: '#Product',
         icon: 'default'
      }, {
         text: '🌐 Source',
         url: 'https://github.com/Lynxcode-id/elyrine-baileys'
      }]
   }]
}, {
   quoted: message
})

// --- Native Flow with Audio in the Footer
sock.sendMessage(jid, {
   text: '🔈 Music in the footer!',
   audioFooter: {
      url: './path/to/audio.mp3'
   }, // --- Like other media upload methods, buffers and streams are supported
   nativeFlow: [{
      text: '👍🏻 Good, next',
      id: '#Next',
      icon: 'review'
   }, {
      text: '👎🏻 Skip',
      id: '#Skip',
      icon: 'default'
   }]
}, {
   quoted: message
})
```

#### 🫙 Hydrated Template

```javascript
sock.sendMessage(jid, {
   title: '👋🏻 Hello',
   image: {
      url: './path/to/image.jpg'
   },
   caption: '🫙 Template!',
   footer: 'elyrine-baileys',
   templateButtons: [{
      text: '👉🏻 Tap Here',
      id: '#Order'
   }, {
      text: '🌐 Source',
      url: 'https://github.com/Lynxcode-id/elyrine-baileys'
   }, {
      text: '📞 Call',
      call: '628123456789'
   }]
}, {
   quoted: message
})
```

### 💳 Sending Payment Messages

#### ➕ Invite Payment

```javascript
sock.sendMessage(jid, {
   paymentInviteServiceType: 3 // 1, 2, or 3
})
```

#### 🧾 Invoice

> [!NOTE]
> Invoice message are not supported yet.

```javascript
sock.sendMessage(jid, {
   image: {
      url: './path/to/image.jpg'
   },
   invoiceNote: '🏷️ Invoice'
})
```

#### 🛍️ Order

```javascript
sock.sendMessage(chat, {
   orderText: '🛍️ Order',
   thumbnail: fs.readFileSync('./path/to/image.jpg') // --- Must in buffer format
}, {
   quoted: message
})
```

#### 💳 Request Payment

```javascript
sock.sendMessage(jid, {
   text: '💳 Request Payment',
   requestPaymentFrom: '0@s.whatsapp.net'
})
```

### 👁️ Other Message Options

#### 🤖 AI Icon

> [!NOTE]
> It only works in private chat (`@s.whatsapp.net`).

```javascript
sock.sendMessage(jid, {
   image: {
      url: './path/to/image.jpg'
   },
   caption: '🤖 With AI icon!',
   ai: true
}, {
   quoted: message
})
```

#### 🕒 Ephemeral

> [!NOTE]
> Wrap message into `ephemeralMessage`

```javascript
sock.sendMessage(jid, {
   image: {
      url: './path/to/image.jpg'
   },
   caption: '👁️ Ephemeral',
   ephemeral: true
})
```

#### 📰 External Ad Reply

> [!NOTE]
> Add an ad thumbnail to messages (may not be displayed on some WhatsApp versions).

```javascript
sock.sendMessage(jid, {
   text: '📰 External Ad Reply',
   externalAdReply: {
      title: '📝 Did you know?',
      body: '❓ I dont know',
      thumbnail: fs.readFileSync('./path/to/image.jpg'), // --- Must in buffer format
      largeThumbnail: false, // --- Or true for bigger thumbnail
      url: 'https://github.com/Lynxcode-id/elyrine-baileys' // --- Optional, used for WhatsApp internal thumbnail caching and direct URL
   }
}, {
   quoted: message
})
```

#### 🧑‍🧑‍🧒 Group Status

> [!NOTE]
> It only works in group chat (`@g.us`)

```javascript
sock.sendMessage(jid, {
   image: {
      url: './path/to/image.jpg'
   },
   caption: '👥 Group Status!',
   groupStatus: true
})
```

#### 🐱 Lottie Sticker

> [!NOTE]
> Wrap message into `lottieStickerMessage`

```javascript
sock.sendMessage(jid, {
   sticker: {
      url: './path/to/sticker.webp'
   },
   isLottie: true
})
```

#### 🧩 Raw

```javascript
sock.sendMessage(jid, {
   extendedTextMessage: {
      text: '📃 Built manually from scratch using the raw WhatsApp proto structure',
      contextInfo: {
         externalAdReply: {
            title: 'elyrine-baileys',
            thumbnail: fs.readFileSync('./path/to/image.jpg'),
            sourceApp: 'whatsapp',
            showAdAttribution: true,
            mediaType: 1
         }
      }
   },
   raw: true
}, {
   quoted: message
})
```

#### 🏷️ Secure Meta Service Label

```javascript
sock.sendMessage(jid, {
   text: '🏷️ Just a label!',
   secureMetaServiceLabel: true
})
```

#### 📑 Spoiler

> [!NOTE]
> Wrap message into `spoilerMessage`

```javascript
sock.sendMessage(jid, {
   image: {
      url: './path/to/image.jpg'
   },
   caption: '❔ Spoiler',
   spoiler: true
})
```

#### 👁️ View Once

> [!NOTE]
> Wrap message into `viewOnceMessage`

```javascript
sock.sendMessage(jid, {
   image: {
      url: './path/to/image.jpg'
   },
   caption: '👁️ View Once',
   viewOnce: true
})
```

#### 👁️ View Once V2

> [!NOTE]
> Wrap message into `viewOnceMessageV2`

```javascript
sock.sendMessage(jid, {
   image: {
      url: './path/to/image.jpg'
   },
   caption: '👁️ View Once V2',
   viewOnceV2: true
})
```

#### 👁️ View Once V2 Extension

> [!NOTE]
> Wrap message into `viewOnceMessageV2Extension`

```javascript
sock.sendMessage(jid, {
   image: {
      url: './path/to/image.jpg'
   },
   caption: '👁️ View Once V2 Extension',
   viewOnceV2Extension: true
})
```

### ♻️ Modify Messages

#### 🗑️ Delete Messages

```javascript
sock.sendMessage(jid, {
   delete: message.key
})
```

#### ✏️ Edit Messages

```javascript
// --- Edit plain text
sock.sendMessage(jid, {
   text: '✨ I mean, nice!',
   edit: message.key
})

// --- Edit media messages caption
sock.sendMessage(jid, {
   caption: '✨ I mean, here is the image!',
   edit: message.key
})
```

### 🧰 Additional Contents

#### 🏷️ Find User ID (JID|PN/LID)

> [!NOTE]
> The ID must contain numbers only (no +, (), or -) and must include the country code with WhatsApp ID format.

```javascript
// --- PN (Phone Number)
const phoneNumber = '6281111111111@s.whatsapp.net'

const ids = await sock.findUserId(phoneNumber)

console.log('🏷️ Got user ID', ':', ids)

// --- LID (Local Identifier)
const lid = '43411111111111@lid'

const ids = await sock.findUserId(lid)

console.log('🏷️ Got user ID', ':', ids)

// --- Output
// {
//    phoneNumber: '6281111111111@s.whatsapp.net',
//    lid: '43411111111111@lid'
// }
// --- Output when failed
// {
//    phoneNumber: '6281111111111@s.whatsapp.net',
//    lid: undefined
// }
// --- Same output shape regardless of input type
```

#### 🔑 Request Custom Pairing Code

> [!NOTE]
> The phone number must contain numbers only (no +, (), or -) and must include the country code.

```javascript
const phoneNumber = '6281111111111'
const customPairingCode = 'STARFALL'

await sock.requestPairingCode(phoneNumber, customPairingCode)

console.log('🔗 Pairing code', ':', customPairingCode)
```

#### 🖼️ Image Processing

> [!NOTE]
> Automatically use available image processing library: `sharp`, `@napi-rs/image`, or `jimp`

```javascript
import { getImageProcessingLibrary } from 'elyrine-baileys'
import { readFile } from 'fs/promises'

const lib = await getImageProcessingLibrary()

const bufferOrFilePath = './path/to/image.jpg'
const width = 512

let output

// --- If sharp installed
if (lib.sharp?.default) {
   const img = lib.sharp.default(bufferOrFilePath)

   output = await img.resize(width)
      .jpeg({ quality: 80 })
      .toBuffer()
}

// --- If @napi-rs/image installed
else if (lib.image?.Transformer) {
   // --- Must in buffer format
   const inputBuffer = Buffer.isBuffer(bufferOrFilePath)
      ? bufferOrFilePath
      : await readFile(bufferOrFilePath)

   const img = new lib.image.Transformer(inputBuffer)

   output = await img.resize(width, undefined, 0)
      .jpeg(50)
}

// --- If jimp installed
else if (lib.jimp?.Jimp) {
   const img = await lib.jimp.Jimp.read(bufferOrFilePath)

   output = await img
      .resize({ w: width, mode: lib.jimp.ResizeStrategy.BILINEAR })
      .getBuffer('image/jpeg', { quality: 50 })
}

// --- Fallback
else {
   throw new Error('No image processing available')
}

console.log('✅ Process completed!')
console.dir(output, { depth: null })
```

#### 📣 Newsletter Management

```javascript
// --- Create a new one
sock.newsletterCreate('elyrine-baileys', '📣 Fresh updates weekly')

// --- Get info
const metadata = sock.newsletterMetadata('1231111111111@newsletter')
console.dir(metadata, { depth: null })

// --- Get subscribers count
const subscribers = await sock.newsletterSubscribers('1231111111111@newsletter')
console.dir(subscribers, { depth: null })

// --- Follow and Unfollow
sock.newsletterFollow('1231111111111@newsletter')
sock.newsletterUnfollow('1231111111111@newsletter')

// --- Mute and Unmute
sock.newsletterMute('1231111111111@newsletter')
sock.newsletterUnmute('1231111111111@newsletter')

// --- Demote admin
sock.newsletterDemote('1231111111111@newsletter', '6281111111111@s.whatsapp.net')

// --- Change owner
sock.newsletterChangeOwner('1231111111111@newsletter', '6281111111111@s.whatsapp.net')

// --- Update newsletter
sock.newsletterUpdate('1231111111111@newsletter', { name: 'elyrine-baileys' })

// --- Change name
sock.newsletterUpdateName('1231111111111@newsletter', '📦 elyrine-baileys')

// --- Change description
sock.newsletterUpdateDescription('1231111111111@newsletter', '📣 Fresh updates weekly')

// --- Change photo
sock.newsletterUpdatePicture('1231111111111@newsletter', {
   url: 'path/to/image.jpg'
})

// --- Remove photo
sock.newsletterRemovePicture('1231111111111@newsletter')

// --- React to a message
sock.newsletterReactMessage('1231111111111@newsletter', '100', '💛')

// --- Get admin count
const count = await sock.newsletterAdminCount('1231111111111@newsletter')

// --- Get all subscribed newsletters
const newsletters = await sock.newsletterSubscribed()
console.dir(newsletters, { depth: null })

// --- Fetch newsletter messages
const messages = sock.newsletterFetchMessages('jid', '1231111111111@newsletter', 50, 0, 0)
console.dir(messages, { depth: null })

// --- Delete newsletter
sock.newsletterDelete('1231111111111@newsletter')
```

#### 👥 Group Management

```javascript
// --- Create a new one and add participants using their JIDs
const group = sock.groupCreate('elyrine-baileys', ['628123456789@s.whatsapp.net'])
console.dir(group, { depth: null })

// --- Get info
const metadata = await sock.groupMetadata(jid)
console.dir(metadata, { depth: null })

// --- Get group invite code
const inviteCode = await sock.groupInviteCode(jid)
console.dir(inviteCode, { depth: null })


// --- Revoke invite link
sock.groupRevokeInvite(jid)

// --- Accept group invite
sock.groupAcceptInvite(inviteCode)

// --- Leave group
sock.groupLeave(jid)

// --- Add participants
sock.groupParticipantsUpdate(jid, ['628123456789@s.whatsapp.net'], 'add')

// --- Remove participants
sock.groupParticipantsUpdate(jid, ['628123456789@s.whatsapp.net'], 'remove')

// --- Promote to admin
sock.groupParticipantsUpdate(jid, ['628123456789@s.whatsapp.net'], 'promote')

// --- Demote from admin
sock.groupParticipantsUpdate(jid, ['628123456789@s.whatsapp.net'], 'demote')

// --- Accept join requests
sock.groupRequestParticipantsUpdate(jid, ['628123456789@s.whatsapp.net'], 'approve')

// --- Change name
sock.groupUpdateSubject(jid, '📦 elyrine-baileys')

// --- Change description
sock.groupUpdateDescription(jid, 'Updated description')

// --- Change photo
sock.updateProfilePicture(jid, {
   url: 'path/to/image.jpg'
})

// --- Remove photo
sock.removeProfilePicture(jid)

// --- Set group as admin only for chatting
sock.groupSettingUpdate(jid, 'announcement')

// --- Set group as open to all for chatting
sock.groupSettingUpdate(jid, 'not_announcement')

// --- Set admin only can edit group info
sock.groupSettingUpdate(jid, 'locked')

// --- Set all participants can edit group info
sock.groupSettingUpdate(jid, 'unlocked')

// --- Set admin only can add participants
sock.groupMemberAddMode(jid, 'admin_add')

// --- Set all participants can add participants
sock.groupMemberAddMode(jid, 'all_member_add')

// --- Enable or disable temporary messages with seconds format
sock.groupToggleEphemeral(jid, 86400)

// --- Disable temporary messages
sock.groupToggleEphemeral(jid, 0)

// --- Enable or disable membership approval mode
sock.groupJoinApprovalMode(jid, 'on')
sock.groupJoinApprovalMode(jid, 'off')

// --- Get all groups metadata
const groups = await sock.groupFetchAllParticipating()
console.dir(groups, { depth: null })

// --- Get pending join requests
const requests = await sock.groupRequestParticipantsList(jid)
console.dir(requests, { depth: null })

// --- Get group info from link
const group = await sock.groupGetInviteInfo('ABC123456789')
console.log('👥 Got group info from invite code', ':', group)

// --- Update bot member label
sock.updateMemberLabel(jid, 'elyrine-baileys')
```

#### 👥 Community Management

```javascript
// --- Create a new one and add description
const community = await sock.communityCreate('elyrine-baileys', '📣 Fresh updates weekly')
console.dir(community, { depth: null })

// --- Create a subgroup for community and add participants using their JIDs
const group = await sock.communityCreateGroup('📢 Announcements', ['628123456789@s.whatsapp.net'], communityJid)

// --- Link an existing group
sock.communityLinkGroup(groupJid, communityJid)

// --- Unlink an existing group
sock.communityUnlinkGroup(groupJid, communityJid)

// --- Get info
const metadata = await sock.communityMetadata(jid)
console.dir(metadata, { depth: null })

// --- Get community invite code
const inviteCode = await sock.communityInviteCode(jid)
console.dir(inviteCode, { depth: null })

// --- Revoke invite link
sock.communityRevokeInvite(jid)

// --- Accept community invite
sock.communityAcceptInvite(inviteCode)

// --- Leave community
sock.communityLeave(jid)

// --- Accept join requests
sock.communityRequestParticipantsUpdate(jid, ['628123456789@s.whatsapp.net'], 'approve')

// --- Change name
sock.communityUpdateSubject(jid, '📦 elyrine-baileys')

// --- Change description
sock.communityUpdateDescription(jid, 'Updated description')

// --- Set community as admin only for chatting
sock.communitySettingUpdate(jid, 'announcement')

// --- Set community as open to all for chatting
sock.communitySettingUpdate(jid, 'not_announcement')

// --- Set admin only can edit community info
sock.communitySettingUpdate(jid, 'locked')

// --- Set all participants can edit community info
sock.communitySettingUpdate(jid, 'unlocked')

// --- Set admin only can add participants
sock.communityMemberAddMode(jid, 'admin_add')

// --- Set all participants can add participants
sock.communityMemberAddMode(jid, 'all_member_add')

// --- Enable or disable temporary messages with seconds format
sock.communityToggleEphemeral(jid, 86400)

// --- Disable temporary messages
sock.communityToggleEphemeral(jid, 0)

// --- Enable or disable membership approval mode
sock.communityJoinApprovalMode(jid, 'on')
sock.communityJoinApprovalMode(jid, 'off')

// --- Get all communities metadata
const communities = await sock.communityFetchAllParticipating()
console.dir(communities, { depth: null })

// --- Get all community linked groups
const linked = await sock.communityFetchLinkedGroups(jid)
console.dir(linked, { depth: null })

// --- Get pending join requests
const requests = await sock.communityRequestParticipantsList(jid)
console.dir(requests, { depth: null })

// --- Get community info from link
const community = await sock.communityGetInviteInfo('ABC123456789')
console.log('👥 Got community info from invite code', ':', community)
```

#### 👤 Profile Management

```javascript
// --- Get user profile picture
const url = await sock.profilePictureUrl(jid, 'image')
console.log('🖼️ Got user profile url', url)

// --- Update profile picture
sock.updateProfilePicture(jid, buffer)
sock.updateProfilePicture(jid, { url })

// --- Remove profile picture
sock.removeProfilePicture(jid)

// --- Update profile name
sock.updateProfileName('My Name')

// --- Update profile status
sock.updateProfileStatus('Available')

// --- Presence
sock.sendPresenceUpdate('available', jid)
sock.presenceSubscribe(jid)

// --- Read receipts
sock.readMessages([message.key])
sock.sendReceipt(jid, participant, [messageId], 'read')

// --- Block user
sock.updateBlockStatus(jid, 'block')

// --- Unblock user
sock.updateBlockStatus(jid, 'unblock')

// --- Fetch blocklist
const blocked = await sock.fetchBlocklist()
console.dir(blocked, { depth: null })

// --- Modify chats
sock.chatModify({
   archive: true,
   lastMessageOrig: message,
   lastMessage: message
}, jid)

// --- Star messages
sock.star(jid, [{ id: messageId, fromMe: true }], true)

// --- Contact
sock.addOrEditContact(jid, { displayName: 'Starseed' })
sock.removeContact(jid)

// --- Label
sock.addChatLabel(jid, labelId)
sock.removeChatLabel(jid, labelId)
sock.addMessageLabel(jid, messageId, labelId)

// --- App state sync
sock.resyncAppState(['regular', 'critical_block'], true)

// --- Get business profile
const profile = await sock.getBusinessProfile(jid)
console.dir(profile, { depth: null })
```

#### 🛒 Business Management

```javascript
// --- Create a new product
const product = await sock.productCreate({
   name: '🧩 Starseed (Premium)',
   description: 'Get a full version of Starseed!',
   price: 100000,
   currency: 'IDR',
   originCountryCode: 'ID',
   images: [
      bufferImage,
      {
         url: './path/to/image.jpg'
      }
   ]
})
console.dir(product, { depth: null })

// --- Update product
await sock.productUpdate(productId, {
   name: '🧩 Starseed (Premium)',
   description: 'Get a full version of Starseed with more features!',
   price: 75000,
   currency: 'IDR',
   images: [
      {
         url: './path/to/image.jpg'
      }
   ]
})

// --- Delete product
sock.productDelete([productId])

// --- Get catalog info
const { products, nextPageCursor } = await sock.getCatalog({
  jid: '628123456789@s.whatsapp.net',
  limit: 10
})

// --- Get collections
const collections = await sock.getCollections('628123456789@s.whatsapp.net', 10)
console.dir(collections, { depth: null })

// --- Get order info
const order = await sock.getOrderDetails(orderId, tokenBase64)
console.dir(order, { depth: null })

// --- Update business profile
await sock.updateBusinessProfile({
   address: 'Jakarta, Indonesia',
   description: '🛒 Official Starseed Store',
   websites: ['https://github.com/Lynxcode-id/elyrine-baileys'],
   email: 'more-more@gmail.com',
   hours: {
      timezone: 'Asia/Jakarta',
      days: [{ day: 'mon', mode: 'open_24h' }]
   }
})

// --- Update cover
sock.updateCoverPhoto({
   url: './path/to/image.jpg'
})

// --- Remove cover
sock.removeCoverPhoto(coverId)

// --- Update quick replies
sock.addOrEditQuickReply({
  shortcut: 'hello',
  message: 'Hello from business account',
})

// --- Remove quick reply
sock.removeQuickReply(timestamp)
```

#### 🔐 Privacy Management

```javascript
// --- Update last seen privacy
sock.updateLastSeenPrivacy('all')
sock.updateLastSeenPrivacy('contacts')
sock.updateLastSeenPrivacy('contact_blacklist')
sock.updateLastSeenPrivacy('nobody')

// --- Update online privacy
sock.updateOnlinePrivacy('all')
sock.updateOnlinePrivacy('match_last_seen')

// --- Update profile picture privacy
sock.updateProfilePicturePrivacy('contacts')

// --- Update status privacy
sock.updateStatusPrivacy('contacts')

// --- Update read receipts privacy
sock.updateReadReceiptsPrivacy('all')
sock.updateReadReceiptsPrivacy('none')

// --- Update groups add privacy
sock.updateGroupsAddPrivacy('all')
sock.updateGroupsAddPrivacy('contacts')

// --- Update messages privacy
sock.updateMessagesPrivacy('all')
sock.updateMessagesPrivacy('contacts')
sock.updateMessagesPrivacy('nobody')

// --- Update call privacy
sock.updateCallPrivacy('everyone')

// --- Update default disappearing mode
sock.updateDefaultDisappearingMode(86400)

// --- Update link previews privacy
sock.updateDisableLinkPreviewsPrivacy(true)
```

#### 📡 Events

```javascript
sock.ev.on('connection.update', (update) => {})
sock.ev.on('creds.update', (update) => {})
sock.ev.on('messaging-history.set', (update) => {})
sock.ev.on('messaging-history.status', (update) => {})
sock.ev.on('chats.upsert', (update) => {})
sock.ev.on('chats.update', (update) => {})
sock.ev.on('chats.delete', (update) => {})
sock.ev.on('chats.lock', (update) => {})
sock.ev.on('lid-mapping.update', (update) => {})
sock.ev.on('presence.update', (update) => {})
sock.ev.on('contacts.upsert', (update) => {})
sock.ev.on('contacts.update', (update) => {})
sock.ev.on('messages.delete', (update) => {})
sock.ev.on('messages.update', (update) => {})
sock.ev.on('messages.media-update', (update) => {})
sock.ev.on('messages.upsert', (update) => {})
sock.ev.on('messages.reaction', (update) => {})
sock.ev.on('message-receipt.update', (update) => {})
sock.ev.on('groups.upsert', (update) => {})
sock.ev.on('groups.update', (update) => {})
sock.ev.on('group-participants.update', (update) => {})
sock.ev.on('group.join-request', (update) => {})
sock.ev.on('group.member-tag.update', (update) => {})
sock.ev.on('blocklist.set', (update) => {})
sock.ev.on('blocklist.update', (update) => {})
sock.ev.on('call', (update) => {})
sock.ev.on('labels.edit', (update) => {})
sock.ev.on('labels.association', (update) => {})
sock.ev.on('newsletter.reaction', (update) => {})
sock.ev.on('newsletter.view', (update) => {})
sock.ev.on('newsletter-participants.update', (update) => {})
sock.ev.on('newsletter-settings.update', (update) => {})
sock.ev.on('settings.update', (update) => {})
```

### 🚀 Try the Bot

A WhatsApp Bot Built with elyrine-baileys.

👉🏻 [Elyrine-AI](https://github.com/Lynxcode-id/elyrine)

A WhatsApp Bot Build with Zapo-JS

👉🏻 [Elyra-AI](https://github.com/Lynxcode-id/ERINE-AI)

## 📣 Credits

Elyrine Baileys exists because of the work of the people below. **Nobody is removed from this list.**

**Elyrine Baileys**
- Developer: **Lynx Decode** (Arman Maulana) – [Lynxcode-id](https://github.com/Lynxcode-id)
- Community: **Elyra Labs**

**Fork base**
- This fork is based on [Baileys (GitHub)](https://github.com/WhiskeySockets/Baileys)
- Protocol Buffer definitions maintained by [WPP Connect](https://github.com/wppconnect-team) via [`wa-proto`](https://github.com/wppconnect-team/wa-proto)

Full credit is attributed to the original maintainers and contributors of Baileys:
- [purpshell](https://github.com/purpshell)
- [jlucaso1](https://github.com/jlucaso1)
- [adiwajshing](https://github.com/adiwajshing)

<!-- Please do not replace my name with yours. It's disrespectful. -->

This fork includes additional enhancements and modifications by [Lia Wynn](https://github.com/itsliaaa) (`@itsliaaa/baileys`, base of this project).

**Merged lineage**
- **Elaina Baileys** by Rexx Hayanasi – original repository: [rexxzyid/elaina-baileys](https://github.com/rexxzyid/elaina-baileys), npm package: [`@rexxhayanasidev/elaina-baileys`](https://www.npmjs.com/package/@rexxhayanasidev/elaina-baileys). Merged modules and compatibility work: MessageBuilder (Button / ButtonV2 / Carousel / AIRich / Toolkit), VoIP + WASM, auth stores (Postgres / MySQL / MongoDB / Redis / NekoDB), TTL cache, modern messages, voice recognition, native-flow checks, AnchorGuard hook and standalone helpers
- **Elaina Baileys** (rilis utama) – npm package: [`@rexxhayanasi/elaina-baileys`](https://www.npmjs.com/package/@rexxhayanasi/elaina-baileys); `@rexxhayanasidev/elaina-baileys` di atas adalah akun kedua developer yang sama
- **NIXCODE MessageBuilder** by **Nixel** (contributor: Ahmad tumbuh kembang) – watermark kept in `lib/MessageBuilder/index.js`, do not remove it
- **VoIP stack** derived from `baileys-caller` by **ShellTear**
- **Axleys** by **axmisu** – `albumParentKey`
- Link preview metadata: [link-preview-js](https://github.com/OP-Engineering/link-preview-js)

> [!CAUTION]
> Do not remove attribution, contributor credits or the MessageBuilder watermark. See [NOTICE.md](NOTICE.md) and [LICENSE](LICENSE).

## 📄 License

MIT – see [LICENSE](LICENSE).

Elyrine Baileys is built on the work of other open-source authors. Their copyright notices are kept in [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md):

- **WhiskeySockets/Baileys** – Rajeh Taher and contributors ([repo](https://github.com/WhiskeySockets/Baileys))
- **itsliaaa/baileys** – Lia Wynn ([repo](https://github.com/itsliaaa/baileys))
- **elaina-baileys** – Rexx Hayanasi / rexxhayanasi ([repo](https://github.com/rexxzyid/elaina-baileys), package [`@rexxhayanasidev/elaina-baileys`](https://www.npmjs.com/package/@rexxhayanasidev/elaina-baileys))
- **elaina-baileys** (rilis utama) – Rexx Hayanasi, package [`@rexxhayanasi/elaina-baileys`](https://www.npmjs.com/package/@rexxhayanasi/elaina-baileys)
- **Elyrine Baileys** – Lynx Decode (Arman Maulana) / Elyra Labs

## 1.5.0 – 1.6.0 additions (Baileys 7.2.2 and 7.2.3)

### Sticker with sound
```js
await sock.sendMessage(jid, { sticker: { url: './sticker.webp' }, sound: { url: './sound.ogg' } })
```
The sound is Ogg Opus or MP4/M4A, up to 1 MB and 30 seconds. Chats that cannot carry it get the plain sticker.

### Chat assignment (WhatsApp Business)
```js
await sock.assignChat(jid, agentId)
await sock.unassignChat(jid)
sock.ev.on('chat-assignment.update', updates => console.log(updates)) // [{ jid, agentId }]
```
This is the minimal version: it sends the assignment and reports changes from other devices. Agent listing is not included yet.

### Products
`productCreate`, `productUpdate` and `productDelete` use the catalog GraphQL endpoint, so they no longer time out.

### Mutex
`makeKeyedMutex().exclusive(task)` runs a task while holding every key. The unkeyed `mutex(task)` still works and logs a one-time deprecation warning.

### Channels and statuses (7.2.3)
```js
// channel reaction: the post's key must carry server_id (kept for posts sent by this socket)
await sock.sendMessage(channelJid, { react: { text: '💚', key: post.key } })
// reaction to a contact's status: pass the status key with its participant
await sock.sendMessage('status@broadcast', { react: { text: '💚', key: msg.key } })
// About: an empty string clears it
await sock.updateProfileStatus('hello')
```
A reply in a channel quotes the post, and a new channel post with a link is sent as a link post.

### Connection and retries (7.2.2 and 7.2.3)
- Keep-alive closes a dead connection with `DisconnectReason.connectionLost` (408) when a ping gets no answer within `keepAliveIntervalMs` plus 5 seconds.
- Saved edge routing is used again on the default address.
- Retries respect `maxMsgRetryCount`, and the phone is asked for a missing message once.
- A message that cannot be decrypted because the chat is restricted arrives as a placeholder with the reason in `messageStubParameters[1]`.
- Media downloads (including history sync and app state) go through `fetchAgent`, for example a `SocksProxyAgent`.
- Pinned chats keep their pin after the first QR sync, and `chats.update` carries a 1:1 chat's disappearing timer.
- Incoming messages fill in `key.remoteJidUsername` and `key.participantUsername` when the sender has a username.
- A group member who changes number reaches `group-participants.update` with the `modify` action; `messageStubParameters` are JSON.
- Pairing code accepts custom browser names.

## 1.7.0 additions (Baileys 7.2.4)

### Scheduled messages
```js
// a text, one image or one video, to a 1:1 chat or a group, at a future time (Date or unix seconds)
const sent = await sock.sendMessage(jid, { text: 'see you tomorrow' }, { scheduledTimestamp: new Date('2026-12-25T08:00:00+08:00') })
// cancel it before it is posted (only messages scheduled from this socket can be cancelled)
await sock.unscheduleMessage(jid, sent.key)
```
The message is encrypted with a reveal key that WhatsApp holds until the time arrives. Incoming scheduled messages are revealed and posted to `messages.upsert` at their scheduled time, and `messages.update` carries the cancel. A chat that already has the maximum number of scheduled messages answers with an `HttpError` (status 419). The older `Utils/scheduled-message.js` helpers are kept as they were.

### Native sticker packs
```js
await sock.sendMessage(jid, {
    stickerPack: {
        name: 'My pack',
        publisher: 'Elyrine',
        cover: fs.readFileSync('./cover.png'),
        stickers: [{ data: fs.readFileSync('./1.webp'), emojis: ['😀'] }]
    }
})
```
Up to 60 stickers; WebP stickers are kept byte for byte, other formats and the pack preview need `sharp`. Not for channels. `downloadMediaMessage` and `updateMediaMessage` understand sticker packs. The Lia-style `cover` / `stickers` keys keep working.

### Usernames
```js
await sock.getUsername()                          // { username, state: 'ACTIVE' | 'RESERVED' | null, key }
await sock.checkUsernameAvailability('my_name')   // { available, suggestions }
await sock.setUsername('my_name')
await sock.removeUsername()
await sock.setUsernameKey('1234')                 // and sock.removeUsernameKey()
await sock.fetchUsernames(jid)                    // other users' usernames
```
Usernames learned from groups, receipts and the blocklist reach you as `contacts.update`; `creds.me.username` follows your own username, including changes made on your phone.

### Blocklist, labels, events
- `sock.fetchBlocklist()` also emits `blocklist.set` with the full list (`{ blocklist: jid[] }`).
- `LabelColor` and `LabelAssociationType` are exported from the package root.
- `getAggregateResponsesInEventMessage` reads event responses correctly (live updates and history sync).

### Buttons
- `replyButtons`, `interactive` and `list` are now sent with the plain `<biz>` node WhatsApp expects (`native_flow name="mixed"` for interactive and reply buttons, `list type="single_select" v="2"`), and a retry resend carries the same node. This is the fix for buttons that only worked on some attempts.
- `replyButtons` go out as an interactive message with native flow quick replies; taps come back through `getInteractiveResponse`.
- Pass `{ hostedBiz: true }` as a send option to keep the previous hosted `<biz>` node for one message.
- The Lia keys (`buttons`, `interactiveButtons`, `secureMetaServiceLabel`) are unchanged.

## 1.8.0 additions (Baileys 7.3.0)

### Buttons
- Structured buttons are sent with `native_flow v="9" name="mixed"` and lists with `list type="product_list" v="2"`, the shape WhatsApp Web uses now. Reply buttons and lists render again.
- Each device gets the message variant it can show: the phone and linked devices are patched separately, also on a retry resend.
- Copy-button offer card: an `interactive` message whose only button is `cta_copy` is shown as a limited-time-offer card.
```js
await sock.sendMessage(jid, { interactive: { body: 'Promo', nativeFlow: {
    buttons: [{ name: 'cta_copy', buttonParamsJson: JSON.stringify({ display_text: 'Copy code', copy_code: 'PROMO10' }) }],
    copyButtonFormat: 'auto' // 'auto' | 'offer' | 'wrapped' | 'interactive'
} } })
```
- `{ hostedBiz: true }` still keeps the old hosted node. The Lia keys are unchanged.

### Polls and events
```js
// vote in a poll (option names or 32 byte hashes; [] removes the vote)
await sock.sendMessage(jid, { pollVote: { key: pollMsg.key, selectedOptions: ['A'] } })
// answer an event: 'going' | 'notGoing' | 'maybe'
await sock.sendMessage(jid, { eventResponse: { key: eventMsg.key, response: 'going', extraGuestCount: 1 } })
// event with a reminder
await sock.sendMessage(jid, { event: { name: 'Meetup', startDate, reminderOffsetSec: 3600 } })
```
The secret of the original message comes from `getMessage`, or pass `messageSecret` (32 bytes) in `pollVote` / `eventResponse`. Poll vote hashes are computed correctly now. Adding poll options came in 1.8.1.

### Keep in chat, location request
```js
await sock.sendMessage(jid, { keep: message.key })     // keep a disappearing message
await sock.sendMessage(jid, { unkeep: message.key })   // undo it
await sock.sendMessage(jid, { requestLocation: true })
```

### Group moderation
```js
await sock.groupAllowAdminReports(groupJid, true)       // let members report messages to admins
await sock.groupReportMessageToAdmins(groupJid, messageId)
await sock.groupFetchAdminReports(groupJid)
```
`groupMetadata` carries `allowAdminReports` and `suspended`.

### Reliability and speed
- App-state sync keys whose ids collide keep every version, so a mutation is verified against the right one (#3227). Removed mutations are skipped, label updates carry type / active / order fields.
- A retry receipt resends only to the device that asked (a primary phone too) and forgets only that device's group sender key (`sock.forgetGroupSenderKey`) (#3237).
- Device lists are cached per `user@server`; sending to many devices yields to the event loop (`mapYielding`) (#2957).
- Group member-tag changes go through one helper; WhatsApp Web version updated to `2.3000.1060042243`.

### Not ported in 1.8.0
Moved to 1.8.1 below, except the voip update, the status-handshake changes in libsignal and the docs PRs.

> Do not install `gifted-btns` next to Baileys: it patches the same message nodes.

## 1.8.1 additions (rest of Baileys 7.3.0)

### Add a poll option (groups)
```js
await sock.sendMessage(groupJid, { addPollOption: { key: pollMsg.key, optionName: 'Option C' } })
```
Groups only, name up to 255 characters, the secret comes from `getMessage` or `messageSecret`. The stanza carries the poll add-option `<meta>`, also on a retry. Receiving add-options is not part of Baileys 7.3.0 either.

### Media
- Video and audio uploads carry a `streamingSidecar`, so WhatsApp can play a video while it is still downloading (#3200). A sidecar passed by the caller is ignored, it only fits the encryption it was made with.
- Audio without a mimetype is typed from the file headers (Ogg, MP4/M4A, MP3, AAC, WAV, AMR, FLAC) before the usual detection runs. Fragmented MP4 videos get their duration from the video track.
- Temp files holding the unencrypted original are created with mode 0600, and a write error stops the encryption instead of hanging.
- `getAudioMimetype(filePath)` is exported from `Utils/messages-media`.

### Proxy and Bun
- Uploads and downloads accept an undici dispatcher (for example a `ProxyAgent`) as `fetchAgent` or `options.agent`; a Node agent goes through `node:https`, and Bun uses `node:https` too (it streams a request body without a Content-Length otherwise). `fetchLatestBaileysVersion` takes `agent` as well.
- `useSqliteAuthState(path, db, { driver })` can force `'bun:sqlite'`, `'node:sqlite'` or `'better-sqlite3'`. Without it Elyrine picks `bun:sqlite` on Bun, else `node:sqlite`, else `better-sqlite3`.
- Business cover photo uploads send the `media_id` the server asks for.

### Still not ported
The Android voip update (`baileys-voip` 0.1.3 is a separate package that Elyrine does not use; Elyrine keeps its own `lib/Voip`), the Bun test setup (Baileys' own CI), the libsignal status-handshake changes and the docs PRs.

## 1.9.0 additions (baileys-voip engine)

A second calling engine next to the old `lib/Voip` (which stays as it is): `baileys-voip` 0.1.1, WhiskeySockets' WebAssembly stack (whatsapp-rust), wired to Elyrine's socket. It talks to the WhatsApp relay through `node-datachannel`, where the old engine uses `@roamhq/wrtc`. Try it when the old engine sits on "connecting".

```sh
npm i node-datachannel   # FFmpeg must be on PATH to play anything but raw PCM
```
```js
import makeWASocket from 'elyrine-baileys'
import { createCallManager, createAudioPlayer, createAudioResource, entersState, CallStatus } from 'elyrine-baileys/lib/Voip/baileys.js'

const sock = makeWASocket({ auth })
const calls = createCallManager(sock)
const player = createAudioPlayer()

// place a call and play a file
const call = await calls.place('6281234567890@s.whatsapp.net')
await entersState(call, CallStatus.Active, 45_000)
call.subscribe(player)
player.play(createAudioResource('./song.mp3'))
call.on('stateChange', (from, to) => console.log(from.status, '->', to.status))

// answer calls
calls.on('incoming', async offer => {
    try {
        const c = await offer.accept()
        await entersState(c, CallStatus.Active, 30_000)
        c.subscribe(player)
    } catch (e) { console.error(e) }
})
```
Video, group calls and call links are in `lib/Voip/baileys-voip/README.md`. Wait until the socket is `open` before `place()`.

- Tested here against Elyrine's socket in a sandbox: the package loads, the WASM starts, and `place()` sends a call `offer` stanza. The relay link and the audio were **not** tested against real WhatsApp.
- It is 0.1.1. `baileys-voip` 0.1.3 adds a UDP dialer for sessions that log in as Android; this copy does not have it. Browser / macOS / Ubuntu logins are fine.
- Only `lib/Voip/baileys-voip/dist/baileys-shim.js` is Elyrine's work (it maps the package onto Elyrine's internals: tc tokens, binary codec, jid helpers). Credit and licence are in `NOTICE.md`.

## 1.9.2 additions (Elaina Baileys 1.5.1)

- **MessageBuilder**: `send()` takes the `<biz>` node from the message itself (`getBuilderBizNode`, exported from `MessageBuilder`) instead of a hard-coded one; the `mixed` native flow stays as the fallback.
- **Duplicate acks** are dropped (`lib/Utils/ack-dedupe.js`); a failed ack can still be retried.
- `<stream:error><ack/>` (500) is treated as a transient `connectionClosed`, so the saved session is kept.
- **VoIP relay tuning** (`baileys-voip`): `VOIP_RELAY_TIMEOUT_MS`, `VOIP_PORT_RANGE=start-end`, `VOIP_BIND_ADDRESS`, `VOIP_DEBUG=1`.
- WhatsApp Web version `2.3000.1060532718`.
- The CTA / `cta_copy` changes of Elaina 1.5.1 are intentionally not included.

## 1.9.3 additions (debug mode)

A trace of every step of a connection and pairing attempt, made for the Android browser login. It is off unless you ask for it.

```bash
ELYRINE_DEBUG=android node index.js        # or: pairing | frames | all | 1
```

```js
makeWASocket({ browser: Browsers.android('Chrome'), elyrineDebug: true })
```

- Output: console lines `[ELYRINE-DBG]` and a JSON-lines file, `./elyrine-debug.log` by default (`ELYRINE_DEBUG_FILE=...`; `ELYRINE_DEBUG_CONSOLE=0` silences the console).
- It records: the socket config (browser, Android, `spoofAndroid`, WA version, saved session, edge routing), the server handshake, a summary of the `ClientPayload` that was sent (platform, osVersion, device, webInfo, pairing-data sizes), the first 60 frames of each connection, `failure` and `stream:error` in full, `pair-device`, `pair-success`, the pairing-code request and the server answer, every `connection.update`, and why the connection ended with a hint for the status code.
- Keys, credentials and message bodies are never written: only sizes and short fingerprints.
- Send `elyrine-debug.log` along with a bug report. Delete it afterwards if you like.

## 1.9.5 security fixes

The security fixes of Baileys 7.3.1. No code changes and no relogin are needed.

- Retry requests for group messages, statuses and status reactions are answered only for people who were meant to receive the message.
- Logs no longer contain the history sync media key or account secrets. Treat older logs as private.
- ffmpeg may only read video formats, so a playlist disguised as a video cannot open other files.
- History sync stops unpacking a part larger than 256 MB.

## Shared group history

Send recent group messages to chosen members, for example someone who just joined. Only those members (and your own devices) receive them.

```js
// `messages` are WAMessage objects you stored yourself (e.g. from `messages.upsert`)
const { sharedMessageKeys } = await sock.sendGroupHistory(groupJid, [newMemberJid], messages)
```

- At most 100 messages from the last 30 days. View-once media, group statuses and expired disappearing messages are left out.
- Options: `limit`, `timeLimitSeconds`, `sendNotice` (default `true`), `pinnedMessages`, `commentMessages`, `themeMessage`, `pollAddOptionMessages`.

To receive history that others send to you:

```js
const sock = makeWASocket({ auth: state, autoImportGroupHistory: true })
sock.ev.on('messaging-history.set', ({ messages }) => console.log(messages.length))
```

Or import one bundle yourself with `await sock.importGroupHistoryBundle(msg)`.

Group settings:

```js
// who may share history with new members: 'all_member_share' or 'admin_share'
await sock.groupMemberShareHistoryMode(groupJid, 'all_member_share')
await sock.groupCreate('Name', participants, { memberShareGroupHistoryMode: 'admin_share' })
const { memberShareGroupHistoryMode } = await sock.groupMetadata(groupJid) // changes also arrive as `groups.update`

// the per-chat history toggle synced with your other devices
await sock.chatModify({ groupHistoryToggle: true }, groupJid) // arrives as `chats.update`
```

## Copy-code buttons and offer cards

```js
// 1. Copy-code button. In private chats phones get an offer card, WhatsApp Web gets a copy button.
export const salinKode = (sock, jid) => sock.sendMessage(jid, {
  interactive: {
    header: { title: 'Blue Shop' },
    body: 'Use BLUE10 for 10% off your next order.',
    nativeFlow: {
      buttons: [{ type: 'cta_copy', text: 'Copy code', code: 'BLUE10' }]
    }
  }
})

// 2. Offer card with a name, code and end date, plus a link button.
export const offerKode = (sock, jid) => sock.sendMessage(jid, {
  interactive: {
    body: 'Use code SAVE20 before it ends',
    nativeFlow: {
      buttons: [{ type: 'cta_url', text: 'Shop now', url: 'https://example.com' }],
      limitedTimeOffer: {
        text: '20% off today',
        copyCode: 'SAVE20',
        expirationTime: Date.now() + 86_400_000 // optional
      }
    }
  }
})

// 3. Offer card that opens a link (no code).
export const offerLink = (sock, jid) => sock.sendMessage(jid, {
  interactive: {
    body: 'See the offer at https://example.com/promo',
    nativeFlow: {
      buttons: [{ type: 'cta_url', text: 'Shop now', url: 'https://example.com' }],
      limitedTimeOffer: {
        text: 'Year-end sale',
        url: 'https://example.com/promo'
      }
    }
  }
})
```

- `copyCode` wins when both `copyCode` and `url` are set.
- The automatic phone / Web split applies to private chats. In groups a `cta_copy` button is sent as is; use `limitedTimeOffer` for a card.
- `nativeFlow.copyButtonFormat`: `'auto'` (default), `'offer'`, `'wrapped'`, `'interactive'`.

## Forms, private relay, dan rich HTML

### Form di dalam chat
1 sampai 3 langkah. Tipe: `choice` (1-100 opsi), `pills` (1-14, tiap pill maks 3 `followUps`), `text` (1-5 kolom). `id` harus unik di seluruh form dan `response` tidak boleh dipakai. Form yang melanggar batas ditolak dengan error 400. Tidak bisa digabung dengan tombol.

```js
await sock.sendMessage(jid, {
  interactive: {
    body: 'Isi form dulu ya',
    form: {
      button: 'Isi form',
      steps: [
        { type: 'choice', id: 'rating', label: 'Pelayanannya?', options: [{ id: 'bagus', title: 'Bagus' }, { id: 'kurang', title: 'Kurang' }] },
        { type: 'pills', id: 'barang', label: 'Pesan apa?', options: [
          { id: 'kaos', title: 'Kaos', followUps: [{ id: 'ukuran', label: 'Ukuran?', options: [{ id: 's', title: 'S' }, { id: 'm', title: 'M' }] }] },
          { id: 'mug', title: 'Mug' }
        ] },
        { type: 'text', label: 'Data', fields: [{ id: 'nama', label: 'Nama', required: true }] }
      ]
    }
  }
})

// baca jawabannya
const res = getInteractiveResponse(msg)
if (res?.type === 'native_flow' && res.answers) console.log(res.answers)
```

### Private relay di grup
Pesan dikirim di grup tapi hanya bisa dibaca anggota yang dipilih. Akun sendiri tetap menerima.

```js
await sock.sendPrivateRelay(groupJid, { text: 'khusus kamu' }, { mode: 'include', target: ['628xxx@s.whatsapp.net'] })
await sock.sendPrivateRelay(groupJid, { text: 'semua kecuali dia' }, { mode: 'exclude', target: '628xxx@s.whatsapp.net' })
await sock.resetGroupSenderKey(groupJid) // bagikan ulang sender key di pesan grup berikutnya
```

Kalau ada target yang bukan anggota grup, tidak ada yang terkirim. Permintaan kirim ulang dari anggota di luar target ditolak selama bot belum restart. Jangan anggap ini pengaman untuk data rahasia: penerima tetap bisa meneruskan atau mengutip pesannya.

### Shortcut rich message
```js
await sock.aiRich().setTitle('Judul').addText('Halo').send(jid)
await sock.sendRichHtml(jid, { title: 'Demo', html: '<button>Klik</button>' })
```

## 1.4.2 additions

```js
// View once
const sock = makeWASocket({ viewOnce: { placeholderResend: true, spoofAndroid: false } })
const media = await readViewOnce(sock, quotedMessage, { store })

// Audio sticker
await sock.sendStAudioMessage(jid, { sticker: { url: './a.webp' }, audio: { url: './a.mp3' } })

// Group theme and newsletter admin profile
await sock.setThemeGroup(groupJid, { /* wallpaper / theme */ })
await sock.newsletterUpdateAdminProfileSetting(newsletterJid, true)
```

Structured `interactive`, `replyButtons`, `template` and `list` content go straight into `sendMessage`. See CHANGELOG 1.4.2.

---

## 🙏 Apology to the elaina-baileys developer

> **To Rexx Hayanasi and everyone who worked on [elaina-baileys](https://github.com/rexxzyid/elaina-baileys) (`@rexxhayanasidev/elaina-baileys`):**

I am sorry. I am sorry from the bottom of my heart for my negligence.

Elyrine Baileys uses a lot of your work: MessageBuilder (Button / ButtonV2 / Carousel / AIRich / Toolkit), VoIP + WASM, the auth stores, the TTL cache, modern messages, voice recognition, the native-flow checks, the AnchorGuard hook and the standalone helpers. I used it, and I did not give you the credit you deserved: the link to your original repository and the name of your package were missing. That was my mistake. It was not your job to remind me, and I should have done it from the start.

I wrote in [NOTICE.md](NOTICE.md) that nobody should remove credit from the people who built the work first. In this case I was the one who fell short of those words. That makes it worse, not better.

What I did about it:
- Added the original repository and the npm package name to the README and to [NOTICE.md](NOTICE.md).
- Added your name and package to `contributors` in `package.json`, so it also shows up on npm.
- Kept the notices that come with your code (the MessageBuilder watermark and the VoIP credits).
- Removed the feature that did not work, instead of leaving a broken feature under a name that includes yours.

The same goes for the base this project stands on. Elyrine Baileys is built on **[itsliaaa/baileys](https://github.com/itsliaaa/baileys)** by [Lia Wynn](https://github.com/itsliaaa) (`@itsliaaa/baileys`), which is itself a fork of the original **[WhiskeySockets/Baileys](https://github.com/WhiskeySockets/Baileys)**. Their credit stays right here with the rest.

What I promise: before I merge any code from another project, I will check its license and its credit requirements first, and put the credit in the same release, not later. This will stay a lesson I remember.

Thank you for your work, and for your patience.

— **Lynx Decode (Arman Maulana)**, Elyrine Baileys

### 🇮🇩 Permintaan maaf (Bahasa Indonesia)

Kepada Rexx Hayanasi dan semua yang mengerjakan elaina-baileys: saya minta maaf sebesar-besarnya atas kelalaian saya.

Elyrine Baileys memakai banyak karya kalian, tetapi credit yang pantas kalian terima, yaitu tautan repo asli dan nama package, belum saya cantumkan. Itu kesalahan saya, dan seharusnya saya lakukan dari awal tanpa menunggu diingatkan. Padahal di NOTICE.md saya sendiri menulis agar credit tidak dihilangkan, jadi saya yang tidak menepati kata-kata itu.

Hal yang sama berlaku untuk dasar proyek ini: Elyrine Baileys dibangun di atas **[itsliaaa/baileys](https://github.com/itsliaaa/baileys)** karya [Lia Wynn](https://github.com/itsliaaa) (`@itsliaaa/baileys`), yang sendiri adalah fork dari **[WhiskeySockets/Baileys](https://github.com/WhiskeySockets/Baileys)** (Baileys asli). Credit mereka juga tetap ada di sini.

Sekarang credit sudah dilengkapi di README, NOTICE.md dan `package.json`. Ke depannya, sebelum menggabungkan kode dari proyek lain, saya akan cek lisensi dan kewajiban credit-nya lebih dulu dan mencantumkannya di rilis yang sama. Ini akan jadi pelajaran yang saya ingat.

Terima kasih atas karya dan kesabarannya.

— **Lynx Decode (Arman Maulana)**

