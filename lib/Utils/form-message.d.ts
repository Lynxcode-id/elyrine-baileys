export type FormChoice = { id: string; title: string };
export type FormChoiceStep = {
    type: 'choice';
    id: string;
    label: string;
    /** 1 to 100 */
    options: FormChoice[];
    multiple?: boolean;
    allowCustomAnswer?: boolean;
    default?: string | string[];
    button?: string;
};
export type FormFollowUp = Omit<FormChoiceStep, 'type' | 'label' | 'button'> & { label?: string };
export type FormPill = FormChoice & { followUps?: FormFollowUp[] };
export type FormPillStep = Omit<FormChoiceStep, 'type' | 'options'> & { type: 'pills'; /** 1 to 14 */ options: FormPill[] };
export type FormTextField = { id: string; label: string; required?: boolean; default?: string };
export type FormTextStep = { type: 'text'; label: string; fields: FormTextField[]; button?: string };
export type FormOptions = {
    button: string;
    /** 1 to 3 */
    steps: Array<FormChoiceStep | FormPillStep | FormTextStep>;
};
export type FormAnswers = Record<string, string | string[]>;

export declare const FORM_NATIVE_FLOW: 'form_message';
export declare const buildFormNativeFlow: (form: FormOptions) => {
    buttons: Array<{ name: string; buttonParamsJson: string }>;
    messageParamsJson: string;
    messageVersion: number;
};
export declare const parseFormAnswers: (params: unknown) => FormAnswers | undefined;
