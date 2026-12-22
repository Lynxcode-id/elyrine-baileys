/** How many versions of one app-state sync key id are kept (the plain id and `${id}.1` ... `${id}.3`) */
export declare const MAX_APP_STATE_SYNC_KEY_VERSIONS = 4;
/** The ids a key id may be stored under, the key received last first */
export declare const getAppStateSyncKeyVersionIds: (keyId: string) => string[];
/**
 * Stores a shared app-state sync key without losing a different key that was stored earlier under the same id.
 * Returns true when the key it replaced was kept.
 */
export declare const storeAppStateSyncKey: (keyStore: { get: (type: 'app-state-sync-key', ids: string[]) => Promise<any> | any; set: (data: any) => Promise<void> | void }, keyId: string, keyData: any) => Promise<boolean>;
