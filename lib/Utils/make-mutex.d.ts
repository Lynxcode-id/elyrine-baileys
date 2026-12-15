export function makeMutex(): {
    mutex(code: any): any;
};
export function makeKeyedMutex(): {
    mutex<T>(key: string, task: () => Promise<T> | T): Promise<T>;
    /** @deprecated pass a key, or use exclusive(task) */
    mutex<T>(task: () => Promise<T> | T): Promise<T>;
    /** Runs after every earlier task, keyed or not; later tasks wait for it. */
    exclusive<T>(task: () => Promise<T> | T): Promise<T>;
};
