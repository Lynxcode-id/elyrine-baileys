export class USyncBusinessProtocol {
    constructor(profileVersion?: string);
    name: string;
    profileVersion: string;
    getQueryElement(): any;
    getUserElement(user: any): any;
    parser(node: any): { verifiedName: any; verifiedLevel: string | null; profileTag: string | null; pnJid: string | null } | null;
}
