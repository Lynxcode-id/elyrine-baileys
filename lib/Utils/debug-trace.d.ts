export interface DebugTrace {
    (stage: string, data?: unknown): void;
    enabled: boolean;
    mode: Record<string, boolean>;
    file?: string;
    frame(node: unknown): void;
    resetFrames(): void;
}
export declare const redact: (value: unknown, depth?: number) => unknown;
export declare const describeNode: (node: unknown, depth?: number) => unknown;
export declare const describeClientPayload: (payload: any) => Record<string, unknown>;
export declare const hintForStatus: (statusCode?: number, reason?: string) => string | undefined;
export declare const createDebugTrace: (config: any, logger?: any) => DebugTrace;
