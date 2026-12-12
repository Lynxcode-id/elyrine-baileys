export interface HumanizeOptions {
    /** typing speed used to size the delay (default 200) */
    wpm?: number;
    minDelayMs?: number;
    maxDelayMs?: number;
    /** random +/- fraction applied to the delay, 0..1 (default 0.25) */
    jitter?: number;
    /** send `composing` / `paused` presence around the message (default true) */
    typing?: boolean;
    /** serialize sends per chat so messages go out in order (default true) */
    queue?: boolean;
}
export function sendHumanized(sock: any, jid: string, content: any, options?: HumanizeOptions, sendOptions?: any): Promise<any>;
