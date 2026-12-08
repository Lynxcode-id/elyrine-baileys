export class AuthFileCorruptError extends Error {
    constructor(path: string, cause?: unknown);
    path: string;
    cause?: unknown;
}
export function useMultiFileAuthState(folder: any): Promise<{
    state: {
        creds: any;
        keys: {
            get: (type: any, ids: any) => Promise<{}>;
            set: (data: any) => Promise<void>;
        };
    };
    saveCreds: () => Promise<any>;
}>;
