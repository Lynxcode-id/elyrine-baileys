/* Elaina Baileys maintained distribution. Upstream notices and license are preserved in LICENSE and NOTICE.md. */
import type { proto } from '../../WAProto/index.js';
import type { FormOptions, FormAnswers } from './form-message.js';

export type InteractiveButton =
    | { type: 'quick_reply'; id: string; text: string }
    | { type: 'cta_url'; text: string; url: string; merchantUrl?: string }
    | { type: 'cta_call'; text: string; phoneNumber: string }
    | { type: 'cta_copy'; text: string; code: string }
    | { type: 'single_select'; title: string; sections: InteractiveSection[] }
    | { type: 'send_location'; text?: string }
    | { name: string; buttonParamsJson?: string; params?: Record<string, unknown> };

export type InteractiveSection = {
    title: string;
    highlightLabel?: string;
    rows: Array<{ id?: string; rowId?: string; header?: string; title: string; description?: string }>;
};

export type InteractiveHeader = {
    title?: string;
    subtitle?: string;
    image?: unknown;
    video?: unknown;
    document?: unknown;
    location?: unknown;
    jpegThumbnail?: Uint8Array;
    mimetype?: string;
    fileName?: string;
};

export type InteractiveContent = {
    header?: InteractiveHeader;
    body?: string;
    footer?: string;
    nativeFlow?: { buttons: InteractiveButton[]; messageParamsJson?: string; messageVersion?: number };
    /** A form people fill in inside the chat (set exactly one of nativeFlow, form, carousel) */
    form?: FormOptions;
    carousel?: {
        cards: Array<{
            header: InteractiveHeader;
            body?: string;
            footer?: string;
            buttons: InteractiveButton[];
        }>;
        cardType?: number;
        messageVersion?: number;
    };
};

export type ReplyButtonsContent = {
    header?: InteractiveHeader;
    body?: string;
    footer?: string;
    buttons: Array<{ id: string; text: string }>;
};

export type TemplateContent = {
    header?: InteractiveHeader;
    body?: string;
    footer?: string;
    templateId?: string;
    buttons: Array<
        | { type: 'quick_reply'; id: string; text: string }
        | { type: 'url'; url: string; text: string }
        | { type: 'call'; phoneNumber: string; text: string }
        | { index?: number; [key: string]: unknown }
    >;
};

export type ListContent = {
    title?: string;
    body?: string;
    buttonText?: string;
    footer?: string;
    sections: InteractiveSection[];
};

export type NativeFlowResponseContent = {
    name: string;
    body?: string;
    params?: Record<string, unknown>;
    paramsJson?: string;
    version?: number;
};

export type InteractiveResponse =
    | { type: 'buttons'; id: string; text: string; quotedId?: string; quotedParticipant?: string }
    | {
          type: 'template';
          id: string;
          text: string;
          index: number;
          carouselCardIndex?: number;
          quotedId?: string;
          quotedParticipant?: string;
      }
    | { type: 'list'; id: string; title: string; description?: string; quotedId?: string; quotedParticipant?: string }
    | {
          type: 'native_flow';
          name: string;
          version?: number;
          paramsJson?: string;
          params?: unknown;
          /** The answers, if this is the reply to a form */
          answers?: FormAnswers;
          id?: string;
          text: string;
          quotedId?: string;
          quotedParticipant?: string;
      };

export declare const buildNativeFlowButton: (button: InteractiveButton) => { name: string; buttonParamsJson: string };
export declare const buildInteractiveMessage: (
    options: InteractiveContent,
    prepareMedia: (media: unknown) => Promise<Record<string, unknown>>,
    logger?: { warn?: (obj: unknown, message: string) => void }
) => Promise<proto.Message.IInteractiveMessage>;
export declare const buildButtonsMessage: (
    options: ReplyButtonsContent,
    prepareMedia: (media: unknown) => Promise<Record<string, unknown>>
) => Promise<proto.Message.IButtonsMessage>;
export declare const buildTemplateMessage: (
    options: TemplateContent,
    prepareMedia: (media: unknown) => Promise<Record<string, unknown>>
) => Promise<{ hydratedTemplate: unknown; hydratedFourRowTemplate: unknown; templateId?: string }>;
export declare const buildListMessage: (options: ListContent) => proto.Message.IListMessage;
export declare const buildReplyButtons: (buttons: ReplyButtonsContent['buttons']) => unknown[];
export declare const buildTemplateButtons: (buttons: TemplateContent['buttons']) => unknown[];
export declare const buildListSections: (sections: InteractiveSection[]) => unknown[];
export declare const buildNativeFlowResponse: (options: NativeFlowResponseContent) => proto.Message.IInteractiveResponseMessage;
export declare const isFormMessage: (message: unknown) => boolean;
export declare const getNativeFlowName: (content: unknown) => string | undefined;
export declare const getBizNodeForMessage: (message: unknown) => { tag: string; attrs: Record<string, string>; content?: unknown[] } | undefined;
export declare const getInteractiveResponse: (message: unknown) => InteractiveResponse | undefined;

export declare const replyButtonsToInteractive: (options: ReplyButtonsContent) => InteractiveContent;
/** Baileys 7.3.0: builds `interactive` content (`{ interactiveMessage }`, or a wrapped message for copy buttons) */
export declare const buildInteractiveContent: (options: any, prepareMedia: (media: any) => Promise<any>, logger?: any) => Promise<any>;
/** Adapts an interactive message to one recipient device (offer card on phones, copy button on linked devices) */
export declare const patchInteractiveMessageForDevice: (message: any, recipientJid: string) => any;
