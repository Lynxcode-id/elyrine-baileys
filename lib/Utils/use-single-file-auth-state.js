import { readFile, rename, open, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { proto } from '../../WAProto/index.js';
import { createMutex } from '../Addon/index.js';
import { initAuthCreds } from './auth-utils.js';
import { BufferJSON } from './generics.js';
import { AuthFileCorruptError } from './use-multi-file-auth-state.js';
const FLUSH_DELAY_MS = 3000;
const files = new Map();
const parseFile = async (path) => {
    let raw;
    try {
        raw = await readFile(path, 'utf-8');
    }
    catch (err) {
        if (err.code === 'ENOENT')
            return { kind: 'missing' };
        if (err.code === 'EISDIR')
            throw new Error(`found something that is not a file at ${path}, either delete it or specify a different location`);
        throw err;
    }
    try {
        return { kind: 'ok', value: JSON.parse(raw, BufferJSON.reviver) };
    }
    catch (cause) {
        return { kind: 'corrupt', cause };
    }
};
const load = async (fileName) => {
    const primary = await parseFile(fileName);
    if (primary.kind === 'ok')
        return primary.value;
    const backup = await parseFile(fileName + '.bak');
    if (backup.kind === 'ok')
        return backup.value;
    if (primary.kind === 'corrupt')
        throw new AuthFileCorruptError(fileName, primary.cause);
    if (backup.kind === 'corrupt')
        throw new AuthFileCorruptError(fileName + '.bak', backup.cause);
    return null;
};
const createShared = (fileName) => {
    const mutex = createMutex();
    const tempFile = fileName + '.temp';
    const shared = { store: null, ver: 0, saved: 0, timer: null, mutex };
    shared.schedule = () => {
        shared.timer ?? (shared.timer = setTimeout(() => {
            shared.flush().catch((err) => {
                process.emitWarning(`auth state flush failed: ${err.message}`);
                shared.schedule();
            });
        }, FLUSH_DELAY_MS));
    };
    shared.flush = () => {
        clearTimeout(shared.timer);
        shared.timer = null;
        return mutex.runExclusive(async () => {
            if (shared.ver === shared.saved)
                return;
            const v = shared.ver;
            const fh = await open(tempFile, 'w');
            try {
                await fh.writeFile(JSON.stringify(shared.store, BufferJSON.replacer));
                await fh.datasync();
            }
            finally {
                await fh.close();
            }
            if ((await parseFile(fileName)).kind === 'ok')
                await copyFile(fileName, fileName + '.bak');
            await rename(tempFile, fileName);
            shared.saved = v;
        });
    };
    return shared;
};
export const useSingleFileAuthState = async (fileName) => {
    const path = resolve(fileName);
    let shared = files.get(path);
    if (!shared)
        files.set(path, shared = createShared(path));
    await shared.mutex.runExclusive(async () => {
        const clean = shared.ver === shared.saved;
        if (shared.store && clean && (await parseFile(path)).kind === 'missing' && (await parseFile(path + '.bak')).kind === 'missing') {
            shared.store = null;
        }
        if (!shared.store) {
            shared.store = Object.assign(Object.create(null), await load(path));
            shared.store.creds ?? (shared.store.creds = initAuthCreds());
        }
    });
    const store = shared.store;
    return {
        state: {
            creds: store.creds,
            keys: {
                get: (type, ids) => {
                    const data = {};
                    for (const id of ids) {
                        const value = store[type + id];
                        data[id] = value && type === 'app-state-sync-key'
                            ? proto.Message.AppStateSyncKeyData.fromObject(value)
                            : value;
                    }
                    return data;
                },
                set: (data) => {
                    for (const type in data) {
                        const items = data[type];
                        for (const id in items) {
                            const value = items[id];
                            if (value)
                                store[type + id] = value;
                            else
                                delete store[type + id];
                        }
                    }
                    shared.ver++;
                    shared.schedule();
                }
            }
        },
        saveCreds: () => {
            shared.ver++;
            return shared.flush();
        },
        flush: shared.flush
    };
};