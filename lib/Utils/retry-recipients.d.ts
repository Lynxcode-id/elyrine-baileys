export declare const createBoundedMap: (max: number) => {
    get: (key: string) => any;
    set: (key: string, value: any) => void;
    delete: (key: string) => boolean;
    clear: () => void;
};
export declare const sentMessageKey: (jid: string, id: string) => string;
export declare const createRecipientRecorder: (sentMessageRecipients: ReturnType<typeof createBoundedMap>) => (jid: string, id: string, recipients: Iterable<string>) => void;
export declare const createRetryAuthorizer: (options: any) => (remoteJid: string, id: string, msg: any, requester: string) => Promise<boolean>;
