export type DisconnectInitiator = 'local' | 'server' | 'transport';
export type SocketStatus = 'idle' | 'connecting' | 'open' | 'closing' | 'reconnecting' | 'closed' | 'destroyed';
export interface ReconnectContext {
    error: Error | undefined;
    /** the status code of `error`, if any (see `DisconnectReason`) */
    statusCode: number | undefined;
    initiatedBy: DisconnectInitiator;
    /** 1 for the first reconnect after a connection opened or `connect()` was called */
    attempt: number;
    isLoggedIn: boolean;
}
/** Returns the delay in ms before reconnecting, or `false` to stay disconnected. */
export type ReconnectPolicy = (context: ReconnectContext) => number | false;
/**
 * The reconnect policy sockets created with `autoConnect: false` use by default.
 * - restart required (515, sent after pairing): reconnect at once
 * - logged out, forbidden, replaced by another client, multi-device mismatch: stop
 * - closed by `disconnect()` or `logout()`: stop
 * - not paired yet (for example the QR codes ran out): stop, so a QR loop does not run forever
 * - anything else: back off 1 s, 2 s, 4 s ... up to 30 s, plus up to 250 ms of jitter
 */
export declare const defaultReconnectPolicy: ({ statusCode, initiatedBy, attempt, isLoggedIn }: ReconnectContext) => number | false;
