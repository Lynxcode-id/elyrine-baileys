/*
 * Ack de-duplication (ported from Elaina Baileys 1.5.1, rewritten without its TTL cache).
 * The same stanza can be acked from two code paths (error handler plus normal flow); the server then
 * sees duplicate acks. A short window per (tag, id, from, participant, recipient, type, error code)
 * drops the repeat, and concurrent sends of the same ack share one promise. A failed send is not
 * remembered, so it can be retried.
 */
const MAX_ENTRIES = 1000;

export const buildAckCacheKey = (node, errorCode) => {
    const attrs = node?.attrs;
    // <status> stanzas are never de-duplicated
    if (!node || node.tag === 'status' || !attrs?.id || !attrs?.from) {
        return undefined;
    }
    return JSON.stringify([
        node.tag,
        attrs.id,
        attrs.from,
        attrs.participant ?? null,
        attrs.recipient ?? null,
        attrs.type ?? null,
        errorCode ?? null
    ]);
};

export const createAckSender = ({ send, onSkip, ttl = 1500 }) => {
    const sent = new Map(); // key -> expiry timestamp
    const inFlight = new Map();
    const prune = now => {
        for (const [key, expires] of sent) {
            if (expires <= now || sent.size > MAX_ENTRIES) {
                sent.delete(key);
            }
        }
    };
    return async (node, errorCode) => {
        const ackKey = buildAckCacheKey(node, errorCode);
        const now = Date.now();
        if (ackKey && (sent.get(ackKey) ?? 0) > now) {
            onSkip?.(node, errorCode);
            return;
        }
        if (ackKey && inFlight.has(ackKey)) {
            return inFlight.get(ackKey);
        }
        const task = Promise.resolve().then(async () => {
            try {
                await send(node, errorCode);
                if (ackKey) {
                    sent.set(ackKey, Date.now() + ttl);
                    if (sent.size > MAX_ENTRIES / 2) {
                        prune(Date.now());
                    }
                }
            }
            finally {
                if (ackKey && inFlight.get(ackKey) === task) {
                    inFlight.delete(ackKey);
                }
            }
        });
        if (ackKey) {
            inFlight.set(ackKey, task);
        }
        return task;
    };
};
