/*
 * Elyrine debug mode: step-by-step trace of a connection / pairing attempt, mainly for the Android browser login.
 *
 * Turn it on with either:
 *   ELYRINE_DEBUG=android      (or: pairing | all | 1 | true; several allowed: ELYRINE_DEBUG=android,frames)
 *   makeWASocket({ elyrineDebug: true })
 *
 * Output goes to the console (prefix [ELYRINE-DBG]) and to a JSON-lines file:
 *   ELYRINE_DEBUG_FILE=./elyrine-debug.log   (default)   ELYRINE_DEBUG_CONSOLE=0   to keep the console quiet
 *
 * Secrets never leave the process: keys, creds and message bodies are not written, only sizes and short
 * fingerprints. Send the log file to whoever helps you debug.
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { platform, release } from 'node:os';
import { proto } from '../../WAProto/index.js';

const MODES = new Set(['android', 'pairing', 'frames', 'all', '1', 'true', 'on']);

const parseModes = (config) => {
    const raw = String(process.env.ELYRINE_DEBUG || '').toLowerCase().split(/[,\s]+/).filter(Boolean);
    const modes = new Set(raw.filter(mode => MODES.has(mode)));
    if (config?.elyrineDebug === true) {
        modes.add('all');
    }
    else if (typeof config?.elyrineDebug === 'string') {
        for (const mode of config.elyrineDebug.toLowerCase().split(/[,\s]+/)) {
            if (MODES.has(mode)) {
                modes.add(mode);
            }
        }
    }
    const all = modes.has('all') || modes.has('1') || modes.has('true') || modes.has('on');
    return { enabled: modes.size > 0, all, android: all || modes.has('android'), pairing: all || modes.has('pairing') || modes.has('android'), frames: all || modes.has('frames') || modes.has('android') };
};

const fingerprint = (value) => {
    try {
        return createHash('sha256').update(Buffer.from(value)).digest('hex').slice(0, 8);
    }
    catch {
        return undefined;
    }
};

/** Safe view of a value: bytes become `{len, fp}`, long strings are cut, depth is limited. */
export const redact = (value, depth = 0) => {
    if (value === null || value === undefined) {
        return value;
    }
    if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
        return { bytes: value.length, fp: fingerprint(value) };
    }
    if (typeof value === 'string') {
        return value.length > 120 ? `${value.slice(0, 120)}…(${value.length})` : value;
    }
    if (typeof value === 'bigint') {
        return String(value);
    }
    if (typeof value !== 'object') {
        return value;
    }
    if (depth >= 6) {
        return '[…]';
    }
    if (Array.isArray(value)) {
        return value.slice(0, 20).map(item => redact(item, depth + 1));
    }
    if (typeof value.toJSON === 'function' && !(value instanceof Error)) {
        try {
            return redact(value.toJSON(), depth + 1);
        }
        catch { /* fall through */ }
    }
    const out = {};
    for (const [key, item] of Object.entries(value).slice(0, 40)) {
        out[key] = /key|secret|private|token|password|signature|pairingCode/i.test(key) && typeof item !== 'number' && typeof item !== 'boolean'
            ? (item instanceof Uint8Array || Buffer.isBuffer(item) ? { bytes: item.length, fp: fingerprint(item) } : '[hidden]')
            : redact(item, depth + 1);
    }
    return out;
};

/** Compact, secret-free view of a binary node: tag, attrs, child tags (and byte sizes of binary content). */
export const describeNode = (node, depth = 0) => {
    if (!node || typeof node !== 'object' || node instanceof Uint8Array) {
        return node instanceof Uint8Array ? { bytes: node.length } : node;
    }
    const out = { tag: node.tag, attrs: redact(node.attrs || {}) };
    if (Array.isArray(node.content)) {
        out.children = depth >= 3 ? node.content.map(child => child?.tag) : node.content.map(child => describeNode(child, depth + 1));
    }
    else if (node.content instanceof Uint8Array || Buffer.isBuffer(node.content)) {
        out.bytes = node.content.length;
    }
    else if (typeof node.content === 'string') {
        out.text = node.content.length > 80 ? `${node.content.slice(0, 80)}…` : node.content;
    }
    return out;
};

/** Summary of the ClientPayload sent at login or registration (no keys, only sizes). */
export const describeClientPayload = (payload) => {
    const ua = payload.userAgent || {};
    const pairing = payload.devicePairingData;
    return {
        mode: pairing ? 'registration' : 'login',
        passive: payload.passive,
        pull: payload.pull,
        username: payload.username ? 'set' : undefined,
        device: payload.device,
        connectType: payload.connectType,
        connectReason: payload.connectReason,
        pushName: payload.pushName ? 'set' : undefined,
        userAgent: {
            platform: ua.platform,
            platformName: proto.ClientPayload?.UserAgent?.Platform?.[ua.platform],
            appVersion: ua.appVersion ? [ua.appVersion.primary, ua.appVersion.secondary, ua.appVersion.tertiary].join('.') : undefined,
            osVersion: ua.osVersion,
            device: ua.device,
            osBuildNumber: ua.osBuildNumber,
            releaseChannel: ua.releaseChannel,
            mcc: ua.mcc,
            mnc: ua.mnc,
            locale: [ua.localeLanguageIso6391, ua.localeCountryIso31661Alpha2].filter(Boolean).join('_')
        },
        webInfo: payload.webInfo ? { webSubPlatform: payload.webInfo.webSubPlatform } : 'none',
        devicePairingData: pairing ? redact(pairing) : undefined
    };
};

/** Known reasons behind a close code. These are hints to narrow things down, not a diagnosis. */
export const hintForStatus = (statusCode, reason) => {
    const text = String(reason || '');
    if (statusCode === 401) {
        return 'loggedOut: the server rejected the identity. During a first pairing it usually means the login payload (platform / device / version) was refused; on a saved session it means the device was removed or the session is invalid.';
    }
    if (statusCode === 403 || statusCode === 406) {
        return 'the account is locked or banned (403 / 406), or the device is not allowed to link.';
    }
    if (statusCode === 405) {
        return 'client too old: the WhatsApp Web version in use is no longer accepted.';
    }
    if (statusCode === 408) {
        return 'timeout: nothing was answered in time (network or firewall), or the QR / pairing code expired.';
    }
    if (statusCode === 428) {
        return 'connection closed by the server or the network (also used for a stream:error that is not fatal).';
    }
    if (statusCode === 440) {
        return 'connectionReplaced: the same session logged in somewhere else.';
    }
    if (statusCode === 500) {
        return 'badSession: the saved session was rejected.';
    }
    if (statusCode === 515) {
        return 'restartRequired: expected right after a successful pairing, reconnect and it should log in.';
    }
    if (statusCode === 516) {
        return 'the server refused the device on this connection (seen with an Android identity); check the client payload above.';
    }
    if (/Mobile API/.test(text)) {
        return 'the mobile API / tcp: URL is not supported.';
    }
    return undefined;
};

const noop = () => { };
noop.enabled = false;
noop.mode = {};

/**
 * `trace(stage, data)`; `trace.enabled` tells whether debug is on. Always returns a function, so callers
 * need no checks. The same function carries `trace.frame(node)` and `trace.mode`.
 */
export const createDebugTrace = (config, logger) => {
    const mode = parseModes(config);
    if (!mode.enabled) {
        return noop;
    }
    const file = resolve(process.env.ELYRINE_DEBUG_FILE || './elyrine-debug.log');
    const toConsole = process.env.ELYRINE_DEBUG_CONSOLE !== '0';
    let fileOk = true;
    try {
        mkdirSync(dirname(file), { recursive: true });
    }
    catch {
        fileOk = false;
    }
    const startedAt = Date.now();
    let frames = 0;
    const trace = (stage, data) => {
        const entry = { t: new Date().toISOString(), ms: Date.now() - startedAt, stage };
        if (data !== undefined) {
            entry.data = redact(data);
        }
        const line = JSON.stringify(entry);
        if (toConsole) {
            console.log(`[ELYRINE-DBG] +${entry.ms}ms ${stage}${data === undefined ? '' : ' ' + JSON.stringify(entry.data)}`);
        }
        if (fileOk) {
            try {
                appendFileSync(file, line + '\n');
            }
            catch {
                fileOk = false;
            }
        }
    };
    trace.enabled = true;
    trace.mode = mode;
    trace.file = file;
    /** First frames of a connection (compact), then only frames that look like failures. */
    trace.frame = (node) => {
        if (!mode.frames) {
            return;
        }
        frames++;
        const tag = node?.tag;
        const important = tag === 'failure' || tag === 'stream:error' || tag === 'xmlstreamend' || (tag === 'iq' && /pair|link_code/.test(JSON.stringify(node.content?.map?.(child => child?.tag) ?? [])));
        if (frames <= 60 || important || mode.all) {
            trace(`frame#${frames}`, describeNode(node));
        }
    };
    trace.resetFrames = () => { frames = 0; };
    trace('debug.start', {
        file,
        modes: Object.keys(mode).filter(key => mode[key] === true),
        node: process.version,
        os: `${platform()} ${release()}`,
        pid: process.pid
    });
    logger?.info?.({ file }, 'Elyrine debug trace is on');
    return trace;
};
