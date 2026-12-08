import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { proto } from '../../WAProto/index.js';
import { createMutex } from '../Addon/index.js';
import { initAuthCreds } from './auth-utils.js';
import { BufferJSON } from './generics.js';
// Lia@Changes 27-10-26 --- Refactored useMultiFileAuthState with atomic writes and per-file mutex for better stability and RAM consumption
/**
 * Thrown when creds.json exists but cannot be parsed (usually a torn write after a crash) and no
 * usable backup is left. It used to be renamed to `.corrupt` and replaced by fresh creds, which
 * silently logged the device out. Now the file is kept and the error is raised, so it can be recovered.
 */
export class AuthFileCorruptError extends Error {
    constructor(path, cause) {
        super(`Auth file is corrupt or unreadable: ${path}`);
        this.name = 'AuthFileCorruptError';
        this.path = path;
        this.cause = cause;
    }
}
const WRITE_BATCH = 32;
const locks = new Map();
const noop = () => { };
const withLock = async (path, fn) => {
    let entry = locks.get(path);
    if (!entry)
        locks.set(path, entry = { mutex: createMutex(), refs: 0 });
    entry.refs++;
    try {
        return await entry.mutex.runExclusive(fn);
    }
    finally {
        if (!--entry.refs)
            locks.delete(path);
    }
};
const writeAtomic = async (path, json, durable, keepBackup) => {
    const tmp = path + '.tmp';
    const fh = await open(tmp, 'w');
    try {
        await fh.writeFile(json);
        if (durable)
            await fh.datasync();
    }
    finally {
        await fh.close();
    }
    // keep the previous good file as `.bak`; a crash between the two renames leaves it for readJson to recover
    if (keepBackup) {
        await rename(path, path + '.bak').catch((err) => {
            if (err.code !== 'ENOENT')
                throw err;
        });
    }
    await rename(tmp, path);
};
const parseFile = async (path) => {
    let raw;
    try {
        raw = await readFile(path, 'utf-8');
    }
    catch (err) {
        if (err.code === 'ENOENT')
            return { kind: 'missing' };
        throw err;
    }
    try {
        return { kind: 'ok', value: JSON.parse(raw, BufferJSON.reviver) };
    }
    catch (cause) {
        return { kind: 'corrupt', cause };
    }
};
/**
 * Reads a JSON file, falling back to its `.bak` when the main file is missing or corrupt.
 * `strict` (creds): a corrupt file with no usable backup throws AuthFileCorruptError.
 * Otherwise (keys) it resolves null, so a damaged key is simply re-created.
 */
const readJson = (path, strict) => withLock(path, async () => {
    const primary = await parseFile(path);
    if (primary.kind === 'ok')
        return primary.value;
    const backup = await parseFile(path + '.bak');
    if (backup.kind === 'ok')
        return backup.value;
    if (strict) {
        if (primary.kind === 'corrupt')
            throw new AuthFileCorruptError(path, primary.cause);
        if (backup.kind === 'corrupt')
            throw new AuthFileCorruptError(path + '.bak', backup.cause);
    }
    return null;
});
// key ids can come from the network (e.g. sender key group ids): keep every file inside the auth folder
const fixFileName = (file) => file.replace(/[/\\]/g, '__').replace(/:/g, '-');
export const useMultiFileAuthState = async (folder) => {
    try {
        await mkdir(folder, { recursive: true });
    }
    catch (err) {
        if (err.code === 'EEXIST' || err.code === 'ENOTDIR')
            throw new Error(`Found something that is not a directory at ${folder}, either delete it or specify a different location`);
        throw err;
    }
    const pathOf = (file) => join(folder, fixFileName(file));
    const credsPath = pathOf('creds.json');
    const creds = await readJson(credsPath, true) ?? initAuthCreds();
    let lastCreds;
    return {
        state: {
            creds,
            keys: {
                get: async (type, ids) => {
                    const data = {};
                    await Promise.all(ids.map(async (id) => {
                        let value = await readJson(pathOf(`${type}-${id}.json`));
                        if (type === 'app-state-sync-key' && value) {
                            value = proto.Message.AppStateSyncKeyData.fromObject(value);
                        }
                        data[id] = value;
                    }));
                    return data;
                },
                set: async (data) => {
                    const tasks = [];
                    for (const category in data) {
                        const items = data[category];
                        for (const id in items) {
                            const value = items[id];
                            const path = pathOf(`${category}-${id}.json`);
                            tasks.push(value
                                ? () => withLock(path, () => writeAtomic(path, JSON.stringify(value, BufferJSON.replacer), false))
                                : () => withLock(path, () => unlink(path).catch((err) => {
                                    if (err.code !== 'ENOENT')
                                        throw err;
                                })));
                        }
                    }
                    for (let i = 0; i < tasks.length; i += WRITE_BATCH) {
                        await Promise.all(tasks.slice(i, i + WRITE_BATCH).map((run) => run()));
                    }
                }
            }
        },
        saveCreds: () => {
            const json = JSON.stringify(creds, BufferJSON.replacer);
            if (json === lastCreds)
                return Promise.resolve();
            return withLock(credsPath, async () => {
                await writeAtomic(credsPath, json, true, true);
                lastCreds = json;
            });
        }
    };
};
