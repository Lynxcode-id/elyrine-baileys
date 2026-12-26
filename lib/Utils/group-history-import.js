/*
 * Shared group history, receiving side (Baileys 7.3.1).
 */
import { HttpError } from '../Addon/index.js';
import { isJidGroup } from '../WABinary/index.js';
import { toNumber, unixTimestampSeconds } from './generics.js';
import { downloadGroupHistoryBundle, GROUP_HISTORY_BUNDLE_TIME_LIMIT_SECONDS, isGroupHistoryReceiver, processGroupHistoryBundle } from './group-history.js';
import { normalizeMessageContent } from './messages.js';

export const makeGroupHistoryImporter = ({ config, logger, ev, getMe, getMediaHost }) => {
    /** bundles this socket imports or imported, so a redelivery is not imported twice */
    const imported = new Map();
    /**
     * Downloads a received MessageHistoryBundle and emits its messages with `messaging-history.set`.
     * The bundle must come from someone else in a group, name me, and be at most 14 days old.
     */
    const importGroupHistoryBundle = async (message) => {
        const bundle = normalizeMessageContent(message.message)?.messageHistoryBundle;
        if (!bundle) {
            throw new HttpError('message is not a group history bundle', { statusCode: 400 });
        }
        const groupJid = message.key.remoteJid;
        if (!groupJid || !isJidGroup(groupJid) || message.key.fromMe) {
            throw new HttpError('only bundles received from others in a group can be imported', { statusCode: 400 });
        }
        const { id: meId, lid: meLid } = getMe();
        if (!isGroupHistoryReceiver(bundle.messageHistoryMetadata, [meId, meLid])) {
            throw new HttpError('this bundle is not addressed to me', { statusCode: 403 });
        }
        const sentAt = toNumber(message.messageTimestamp);
        if (!(sentAt > 0) || sentAt + GROUP_HISTORY_BUNDLE_TIME_LIMIT_SECONDS < unixTimestampSeconds()) {
            throw new HttpError('group history bundle expired', { statusCode: 410 });
        }
        const history = await downloadGroupHistoryBundle(bundle, {
            host: getMediaHost(),
            options: config.options,
            ...(config.fetchAgent ? { agent: config.fetchAgent } : {})
        });
        const messages = processGroupHistoryBundle(message, history, { meId, meLid });
        logger.info({ bundle: message.key.id, group: groupJid, count: messages.length }, 'imported group history bundle');
        if (messages.length) {
            ev.emit('messaging-history.set', { chats: [], contacts: [], messages });
        }
        return messages;
    };
    const maybeAutoImportGroupHistory = (msg) => {
        const bundle = normalizeMessageContent(msg.message)?.messageHistoryBundle;
        const bundleId = msg.key.id;
        if (!config.autoImportGroupHistory || !bundle || msg.key.fromMe || !bundleId) {
            return;
        }
        const { id: meId, lid: meLid } = getMe();
        if (!isGroupHistoryReceiver(bundle.messageHistoryMetadata, [meId, meLid])) {
            return;
        }
        const dedupeKey = `${msg.key.remoteJid}:${bundleId}`;
        if (imported.has(dedupeKey)) {
            return;
        }
        imported.set(dedupeKey, true);
        if (imported.size > 256) {
            imported.delete(imported.keys().next().value);
        }
        // runs on its own so a slow download does not hold up message handling
        importGroupHistoryBundle(msg).catch(err => {
            imported.delete(dedupeKey);
            logger.warn({ err, bundle: bundleId }, 'failed to import group history bundle');
        });
    };
    return { importGroupHistoryBundle, maybeAutoImportGroupHistory };
};
