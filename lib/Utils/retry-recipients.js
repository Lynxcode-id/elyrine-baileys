/*
 * Retry receipts: resend a group / status message only to someone who was meant to get it
 * (Baileys 7.3.1, GHSA-x2pr-g2wh-m7pq).
 */
import { areJidsSameUser, isHostedLidUser, isJidGroup, isJidStatusBroadcast, isLidUser, jidNormalizedUser } from '../WABinary/index.js';
import { isGroupHistoryReceiver } from './group-history.js';
import { normalizeMessageContent } from './messages.js';

/** Map that drops its oldest entry once it holds more than `max`. */
export const createBoundedMap = (max) => {
    const entries = new Map();
    return {
        get: key => entries.get(key),
        set: (key, value) => {
            entries.delete(key);
            entries.set(key, value);
            if (entries.size > max) {
                entries.delete(entries.keys().next().value);
            }
        },
        delete: key => entries.delete(key),
        clear: () => entries.clear()
    };
};

export const sentMessageKey = (jid, id) => `${jid}\u0000${id}`;

/**
 * Remembers the recipients of each sent group / status message. Sends to the same people share one set.
 */
export const createRecipientRecorder = (sentMessageRecipients) => {
    const lastRecipients = createBoundedMap(256);
    return (jid, id, recipients, { strict = false } = {}) => {
        const users = new Set();
        for (const recipient of recipients) {
            const user = recipient ? jidNormalizedUser(recipient) : '';
            if (user) {
                users.add(user);
            }
        }
        if (strict) {
            // its own set, never shared with a send to the whole group
            users.strict = true;
            sentMessageRecipients.set(sentMessageKey(jid, id), users);
            return;
        }
        const last = lastRecipients.get(jid);
        const isSame = last?.size === users.size && [...users].every(user => last.has(user));
        const shared = isSame ? last : users;
        lastRecipients.set(jid, shared);
        sentMessageRecipients.set(sentMessageKey(jid, id), shared);
    };
};

const isLidJid = jid => !!isLidUser(jid) || !!isHostedLidUser(jid);

export const createRetryAuthorizer = ({ getMe, lidMapping, groupMetadata, cachedGroupMetadata, sentMessageRecipients, logger }) => {
    const isOwnAccount = (jid) => {
        const { id: meId, lid: meLid } = getMe();
        return isLidJid(jid) ? !!meLid && areJidsSameUser(jid, meLid) : areJidsSameUser(jid, meId);
    };
    /** the requester, plus its other address (LID / PN) when it is already known locally */
    const getCandidates = async (requester) => {
        const user = jidNormalizedUser(requester);
        const candidates = [user];
        try {
            const alternate = isLidJid(user)
                ? await lidMapping.getPNForLID(user)
                : (await lidMapping.getLIDsForPNs([user], { useUSync: false }))?.[0]?.lid;
            if (alternate) {
                candidates.push(jidNormalizedUser(alternate));
            }
        }
        catch (err) {
            logger.warn({ err, requester }, 'failed to resolve alternate addressing for retry requester');
        }
        return candidates;
    };
    // lookups that run now, so many retries for one group ask the server once
    const groupLookups = new Map();
    const fetchGroup = (jid) => {
        let lookup = groupLookups.get(jid);
        if (!lookup) {
            lookup = Promise.resolve()
                .then(() => groupMetadata(jid))
                .catch(err => {
                logger.warn({ err, jid }, 'could not check whether a retry requester is in the group');
                return undefined;
            })
                .finally(() => groupLookups.delete(jid));
            groupLookups.set(jid, lookup);
        }
        return lookup;
    };
    return async (remoteJid, id, msg, requester) => {
        if (isOwnAccount(requester)) {
            return true;
        }
        // a history bundle is only for the members it names (matched per PN / LID, GHSA-jh5r)
        const bundle = normalizeMessageContent(msg)?.messageHistoryBundle;
        if (bundle) {
            const candidates = await getCandidates(requester);
            return isGroupHistoryReceiver(bundle.messageHistoryMetadata, candidates);
        }
        // a status reaction only ever goes to the status poster (and our own devices), also after a restart
        if (isJidStatusBroadcast(remoteJid)) {
            const content = normalizeMessageContent(msg);
            const target = content?.reactionMessage?.key || content?.encReactionMessage?.targetMessageKey;
            if (target) {
                if (target.fromMe) {
                    return false;
                }
                if (target.participant) {
                    const poster = jidNormalizedUser(target.participant);
                    const candidates = await getCandidates(requester);
                    return candidates.includes(poster);
                }
            }
        }
        const recorded = sentMessageRecipients.get(sentMessageKey(remoteJid, id));
        if (recorded?.strict) {
            const candidates = await getCandidates(requester);
            return candidates.some(candidate => recorded.has(candidate));
        }
        if (recorded) {
            const candidates = await getCandidates(requester);
            if (candidates.some(candidate => recorded.has(candidate))) {
                return true;
            }
            // a member list that came from the app can have been out of date when the message was sent
            if (!isJidGroup(remoteJid) || !cachedGroupMetadata) {
                return false;
            }
        }
        // after a restart nothing says who got a status, a broadcast or a direct message
        if (!isJidGroup(remoteJid)) {
            return true;
        }
        const candidates = await getCandidates(requester);
        const isMember = metadata => !!metadata?.participants?.some(({ id: pid, lid, phoneNumber }) => [pid, lid, phoneNumber].some(jid => !!jid && candidates.includes(jidNormalizedUser(jid))));
        let cached;
        try {
            cached = await cachedGroupMetadata?.(remoteJid);
        }
        catch (err) {
            logger.warn({ err, jid: remoteJid }, 'cachedGroupMetadata failed');
        }
        // the list the app keeps can miss someone who is in the group by now
        return isMember(cached) || isMember(await fetchGroup(remoteJid));
    };
};
