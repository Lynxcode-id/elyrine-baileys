import { proto } from '../../WAProto/index.js';
import { HttpError } from '../Addon/index.js';
import { QueryIds, XWAPaths } from '../Types/index.js';
import { generateMessageIDV2 } from '../Utils/generics.js';
import { generateProfilePicture } from '../Utils/messages-media.js';
import { getBinaryNodeChild, getBinaryNodeChildren, S_WHATSAPP_NET } from '../WABinary/index.js';
import { makeGroupsSocket } from './groups.js';
import { executeWMexQuery as genericExecuteWMexQuery } from './mex.js';
const NEWSLETTER_REACTION_SETTINGS = new Set(['ALL', 'BASIC', 'NONE', 'BLOCKLIST']);
const NEWSLETTER_METADATA_TYPES = new Set(['JID', 'INVITE']);
const NEWSLETTER_VIEW_ROLES = new Set(['GUEST', 'ADMIN', 'OWNER', 'SUBSCRIBER']);
/** The `input` of the newsletter metadata query: `type` is JID or INVITE, `view_role` is always sent (GUEST by default). */
export const toNewsletterMetadataInput = (type, key, viewRole) => {
    const inputType = String(type).toUpperCase();
    if (!NEWSLETTER_METADATA_TYPES.has(inputType)) {
        throw new HttpError('newsletter metadata type must be jid or invite', { statusCode: 400, data: { type } });
    }
    const role = String(viewRole ?? 'GUEST').toUpperCase();
    if (!NEWSLETTER_VIEW_ROLES.has(role)) {
        throw new HttpError(`newsletter view role must be one of ${[...NEWSLETTER_VIEW_ROLES].join(', ')}`, { statusCode: 400, data: { viewRole } });
    }
    return { key, type: inputType, view_role: role };
};
/** Variables of the admin profile setting mutation (show the admin's profile on channel posts). */
export const toNewsletterAdminProfileSettingInput = (jid, enabled) => {
    if (typeof jid !== 'string' || !jid.endsWith('@newsletter')) {
        throw new TypeError(`${JSON.stringify(jid)} is not a newsletter jid`);
    }
    if (typeof enabled !== 'boolean') {
        throw new TypeError('newsletter admin profile setting must be a boolean');
    }
    return {
        newsletter_id: jid,
        updates: {
            settings: {
                admin_profiles_enabled: enabled
            }
        }
    };
};
const parseNewsletterCreateResponse = (response) => {
    if (!response?.id) {
        throw new HttpError('Failed to create newsletter, the response has no id', { statusCode: 400, data: response });
    }
    // A channel created without a picture comes back with `picture: null`
    // (WAWebMexCreateNewsletterJobMutation selects it as a nullable XWA2Picture).
    const { id, thread_metadata: thread, viewer_metadata: viewer } = response;
    return {
        id: id,
        owner: undefined,
        name: thread?.name?.text ?? '',
        creation_time: thread?.creation_time ? parseInt(thread.creation_time, 10) : undefined,
        description: thread?.description?.text,
        invite: thread?.invite,
        subscribers: thread?.subscribers_count ? parseInt(thread.subscribers_count, 10) : undefined,
        verification: thread?.verification,
        picture: thread?.picture
            ? {
                id: thread.picture.id,
                directPath: thread.picture.direct_path
            }
            : undefined,
        mute_state: viewer?.mute
    };
};
const parseNewsletterMetadata = (result) => {
    if (typeof result !== 'object' || result === null) {
        return null;
    }
    if ('id' in result && typeof result.id === 'string') {
        return result;
    }
    if ('result' in result && typeof result.result === 'object' && result.result !== null && 'id' in result.result) {
        return result.result;
    }
    return null;
};
export const makeNewsletterSocket = (config) => {
    const sock = makeGroupsSocket(config);
    const { query, generateMessageTag } = sock;
    const executeWMexQuery = (variables, queryId, dataPath) => {
        return genericExecuteWMexQuery(variables, queryId, dataPath, query, generateMessageTag);
    };
    const newsletterUpdate = async (jid, updates) => {
        const variables = {
            newsletter_id: jid,
            updates: {
                settings: null,
                ...updates
            }
        };
        return executeWMexQuery(variables, QueryIds.UPDATE_METADATA, 'xwa2_newsletter_update');
    };
    return {
        ...sock,
        executeWMexQuery,
        newsletterCreate: async (name, description) => {
            const variables = {
                input: {
                    name,
                    description: description ?? null
                }
            };
            const rawResponse = await executeWMexQuery(variables, QueryIds.CREATE, XWAPaths.xwa2_newsletter_create);
            return parseNewsletterCreateResponse(rawResponse);
        },
        newsletterUpdate,
        newsletterSubscribers: async (jid) => {
            return executeWMexQuery({ newsletter_id: jid }, QueryIds.SUBSCRIBERS, XWAPaths.xwa2_newsletter_subscribers);
        },
        // Lia@Changes 29-01-26 --- Add newsletterSubscribed to fetch all subscribed newsletters (similar to groupFetchAllParticipating (⁠ ⁠╹⁠▽⁠╹⁠ ⁠))
        newsletterSubscribed: async () => {
            return executeWMexQuery({}, QueryIds.SUBSCRIBED, XWAPaths.xwa2_newsletter_subscribed);
        },
        newsletterMetadata: async (type, key, options = {}) => {
            const input = toNewsletterMetadataInput(type, key, options.viewRole);
            const variables = {
                fetch_creation_time: options.fetchCreationTime ?? true,
                fetch_full_image: options.fetchFullImage ?? input.type !== 'INVITE',
                fetch_viewer_metadata: options.fetchViewerMetadata ?? true,
                input
            };
            let result;
            try {
                result = await executeWMexQuery(variables, QueryIds.METADATA, XWAPaths.xwa2_newsletter_metadata);
            }
            catch (error) {
                // the server did not know the current query: retry once the way it was asked before 1.4.2
                const status = error?.output?.statusCode;
                if (status !== 400 && status !== 404) {
                    throw error;
                }
                const { view_role: _viewRole, ...legacyInput } = input;
                result = await executeWMexQuery({ ...variables, fetch_full_image: true, input: legacyInput }, QueryIds.METADATA_LEGACY, XWAPaths.xwa2_newsletter_metadata);
            }
            return parseNewsletterMetadata(result);
        },
        newsletterFollow: (jid) => {
            return executeWMexQuery({ newsletter_id: jid }, QueryIds.FOLLOW, XWAPaths.xwa2_newsletter_join_v2);
        },
        newsletterUnfollow: (jid) => {
            return executeWMexQuery({ newsletter_id: jid }, QueryIds.UNFOLLOW, XWAPaths.xwa2_newsletter_leave_v2);
        },
        newsletterMute: (jid) => {
            return executeWMexQuery({ newsletter_id: jid }, QueryIds.MUTE, XWAPaths.xwa2_newsletter_mute_v2);
        },
        newsletterUnmute: (jid) => {
            return executeWMexQuery({ newsletter_id: jid }, QueryIds.UNMUTE, XWAPaths.xwa2_newsletter_unmute_v2);
        },
        newsletterUpdateAdminProfileSetting: async (jid, enabled) => {
            const response = await executeWMexQuery(toNewsletterAdminProfileSettingInput(jid, enabled), QueryIds.UPDATE_ADMIN_PROFILE_SETTING, 'xwa2_newsletter_update');
            return {
                id: response?.id ?? jid,
                state: response?.state?.type
            };
        },
        newsletterUpdateReactions: async (jid, setting) => {
            const value = String(setting ?? '').toUpperCase();
            if (!NEWSLETTER_REACTION_SETTINGS.has(value)) {
                throw new HttpError(`reaction setting must be one of ${[...NEWSLETTER_REACTION_SETTINGS].join(', ')}`, { statusCode: 400, data: { setting } });
            }
            return await newsletterUpdate(jid, { settings: { reaction_codes: { value } } });
        },
        newsletterUpdateName: async (jid, name) => {
            return await newsletterUpdate(jid, { name });
        },
        newsletterUpdateDescription: async (jid, description) => {
            return await newsletterUpdate(jid, { description });
        },
        newsletterUpdatePicture: async (jid, content) => {
            const { img } = await generateProfilePicture(content);
            return await newsletterUpdate(jid, { picture: img.toString('base64') });
        },
        newsletterRemovePicture: async (jid) => {
            return await newsletterUpdate(jid, { picture: '' });
        },
        newsletterReactMessage: async (jid, serverId, reaction) => {
            // WASmaxMessagePublishNewsletterRPC expects a message stanza ID (WAWebMsgKey.newId), not an IQ tag,
            // and reports rejections on the <ack error="..."> attribute rather than an <error> child node.
            const result = await query({
                tag: 'message',
                attrs: {
                    to: jid,
                    ...(reaction ? {} : { edit: '7' }),
                    type: 'reaction',
                    server_id: serverId,
                    id: generateMessageIDV2(config.auth?.creds?.me?.id)
                },
                content: [
                    {
                        tag: 'reaction',
                        attrs: reaction ? { code: reaction } : {}
                    }
                ]
            });
            if (result?.attrs?.error) {
                throw new HttpError('Server rejected the newsletter reaction', {
                    statusCode: Number(result.attrs.error) || 502,
                    data: result
                });
            }
        },
        newsletterFetchMessages: async (type, key, count, after, before) => {
            // WA Web: GetNewsletterMessages endpoint
            // Request: iq(to=s.whatsapp.net) -> messages(count, type, jid|key, [after|before])
            const messagesAttrs = {
                count: count.toString(),
                type,
                [type === 'jid' ? 'jid' : 'key']: key
            };
            if (after) {
                messagesAttrs.after = after.toString();
            }
            if (before) {
                messagesAttrs.before = before.toString();
            }
            const result = await query({
                tag: 'iq',
                attrs: {
                    id: generateMessageTag(),
                    type: 'get',
                    xmlns: 'newsletter',
                    to: S_WHATSAPP_NET
                },
                content: [
                    {
                        tag: 'messages',
                        attrs: messagesAttrs
                    }
                ]
            });
            // Response: iq -> messages(jid="newsletter_jid") -> message[]
            const messagesNode = getBinaryNodeChild(result, 'messages');
            if (!messagesNode) {
                return [];
            }
            // The response messages node carries the newsletter JID
            const newsletterJid = messagesNode.attrs.jid || (type === 'jid' ? key : undefined);
            const messages = [];
            // WA Web: mapChildrenWithTag(messages, "message", 0, 300, ...)
            for (const child of getBinaryNodeChildren(messagesNode, 'message')) {
                const plaintextNode = getBinaryNodeChild(child, 'plaintext');
                if (!plaintextNode?.content) {
                    continue;
                }
                try {
                    const contentBuf = typeof plaintextNode.content === 'string'
                        ? Buffer.from(plaintextNode.content, 'binary')
                        : Buffer.from(plaintextNode.content);
                    const messageProto = proto.Message.decode(contentBuf).toJSON();
                    const fullMessage = proto.WebMessageInfo.fromObject({
                        key: {
                            remoteJid: newsletterJid,
                            id: child.attrs.id || child.attrs.server_id,
                            server_id: child.attrs.server_id,
                            fromMe: false
                        },
                        message: messageProto,
                        messageTimestamp: child.attrs.t ? +child.attrs.t : undefined
                    }).toJSON();
                    messages.push(fullMessage);
                }
                catch (error) {
                    config.logger.error({ error }, 'Failed to decode newsletter message');
                }
            }
            return messages;
        },
        subscribeNewsletterUpdates: async (jid) => {
            const result = await query({
                tag: 'iq',
                attrs: {
                    id: generateMessageTag(),
                    type: 'set',
                    xmlns: 'newsletter',
                    to: jid
                },
                content: [{ tag: 'live_updates', attrs: {}, content: [] }]
            });
            const liveUpdatesNode = getBinaryNodeChild(result, 'live_updates');
            const duration = liveUpdatesNode?.attrs?.duration;
            return duration ? { duration: duration } : null;
        },
        newsletterAdminCount: async (jid) => {
            const response = await executeWMexQuery({ newsletter_id: jid }, QueryIds.ADMIN_COUNT, XWAPaths.xwa2_newsletter_admin_count);
            return response.admin_count;
        },
        newsletterChangeOwner: async (jid, newOwnerJid) => {
            await executeWMexQuery({ newsletter_id: jid, user_id: newOwnerJid }, QueryIds.CHANGE_OWNER, XWAPaths.xwa2_newsletter_change_owner);
        },
        newsletterDemote: async (jid, userJid) => {
            await executeWMexQuery({ newsletter_id: jid, user_id: userJid }, QueryIds.DEMOTE, XWAPaths.xwa2_newsletter_demote);
        },
        newsletterDelete: async (jid) => {
            await executeWMexQuery({ newsletter_id: jid }, QueryIds.DELETE, XWAPaths.xwa2_newsletter_delete_v2);
        }
    };
};
