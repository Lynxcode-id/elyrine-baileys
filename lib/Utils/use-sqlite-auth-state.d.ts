export function useSqliteAuthState(dbPath: any, ownedDatabase?: any, options?: { driver?: 'better-sqlite3' | 'node:sqlite' | 'bun:sqlite' }): Promise<{
    state: {
        creds: any;
        keys: {
            get: (type: any, ids: any) => {};
            set: (data: any) => void;
        };
    };
    saveCreds: () => void;
    close: () => any;
}>;
