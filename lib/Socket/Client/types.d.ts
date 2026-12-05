export class AbstractSocketClient {
    constructor(url: any, config: any);
    url: any;
    config: any;
    /** Called when an async listener on this client rejects. */
    onListenerError?: (err: unknown, event: string | symbol) => void;
}
