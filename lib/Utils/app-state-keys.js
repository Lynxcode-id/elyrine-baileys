/**
 * How many versions of one app-state sync key id are kept.
 *
 * A key id is only the sharing device id and an epoch, and WhatsApp can share
 * two different keys under the same id. Records encrypted with either key can
 * stay live in a collection, so overwriting the older key makes those records
 * undecryptable and the whole snapshot fails with "decryption failed".
 * The key received last stays under the plain id; the key it replaced is kept
 * under `${id}.1`, `${id}.2`, ...
 */
export const MAX_APP_STATE_SYNC_KEY_VERSIONS = 4;
export const getAppStateSyncKeyVersionIds = (keyId) => {
    const ids = [keyId];
    for (let i = 1; i < MAX_APP_STATE_SYNC_KEY_VERSIONS; i++)
        ids.push(`${keyId}.${i}`);
    return ids;
};
const sameBytes = (a, b) => !!a?.length && !!b?.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
/**
 * Stores a shared app-state sync key without losing a different key that was
 * stored earlier under the same id. Earlier keys go to `${id}.1` (replaced
 * most recently) through `${id}.3`; when all are used, the oldest is dropped.
 * Returns true when the key it replaced was kept.
 */
export const storeAppStateSyncKey = async (keyStore, keyId, keyData) => {
    const ids = getAppStateSyncKeyVersionIds(keyId);
    const stored = await keyStore.get('app-state-sync-key', ids);
    const current = stored[keyId];
    const write = { [keyId]: keyData };
    const keep = !!current?.keyData?.length && !sameBytes(current.keyData, keyData.keyData);
    if (keep) {
        const earlier = [current];
        for (const id of ids.slice(1)) {
            const data = stored[id];
            if (data?.keyData?.length &&
                !sameBytes(data.keyData, keyData.keyData) &&
                !earlier.some(key => sameBytes(key.keyData, data.keyData))) {
                earlier.push(data);
            }
        }
        ids.slice(1).forEach((id, i) => {
            if (earlier[i] || stored[id])
                write[id] = earlier[i] ?? null;
        });
    }
    await keyStore.set({ 'app-state-sync-key': write });
    return keep;
};
