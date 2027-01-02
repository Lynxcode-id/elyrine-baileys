import type { PaymentButton, PixCodeOptions } from '../Types/index.js';
type NativeFlowParams = {
    name: string;
    params: Record<string, unknown>;
};
/**
 * Makes a static Pix code (copia e cola) from a Pix key, like WhatsApp does (WAWebPixCodeUtils.getPixStaticCode).
 * People can paste it in their bank app, or scan it as a QR code.
 *
 * @param options - the key, the name of its owner and the amount
 * @returns the code
 * @throws `Boom` 400 if a value doesn't fit in a Pix code
 */
export declare const makePixCode: ({ name, key, total, referenceId }: PixCodeOptions) => string;
/**
 * Turns a payment button into the name and parameters WhatsApp reads
 * (WAWebBizSendOrderAction, WAWebUprPaymentRequestParams, WAWebBrPaymentRequest, WAWebPaymentReminder).
 *
 * @param button - the button
 * @returns the native flow name and its parameters
 * @throws `Boom` 400 if a required value is missing or an amount isn't a whole number
 */
export declare const buildPaymentButton: (button: PaymentButton) => NativeFlowParams;
export {};
