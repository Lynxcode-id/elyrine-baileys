export class USyncPictureProtocol {
    constructor(type?: string);
    name: string;
    type: string;
    getQueryElement(): any;
    getUserElement(user: any): any;
    parser(node: any): { id: string | null; directPath: string | null; hash: string | null } | null;
}
