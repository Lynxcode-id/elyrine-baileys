export function verifyNoiseCertificateChain(certChain: Uint8Array, serverStaticKey: Uint8Array, root?: { publicKey: Uint8Array; serial?: number }): void;
export function makeNoiseHandler({ keyPair: { private: privateKey, public: publicKey }, NOISE_HEADER, logger, routingInfo, certificateRoot }: {
    keyPair: {
        private: any;
        public: any;
    };
    NOISE_HEADER: any;
    logger: any;
    routingInfo?: any;
    /** overrides WhatsApp's root for the server certificate check; only for test servers */
    certificateRoot?: { publicKey: Uint8Array; serial?: number };
}): {
    encrypt: (plaintext: any) => any;
    decrypt: (ciphertext: any) => any;
    authenticate: (data: any) => void;
    mixIntoKey: (data: any) => void;
    finishInit: () => Promise<void>;
    processHandshake: ({ serverHello }: {
        serverHello: any;
    }, noiseKey: any) => any;
    encodeFrame: (data: any) => any;
    decodeFrame: (newData: any, onFrame: any) => Promise<void>;
};
