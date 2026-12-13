export type BrowserTuple = [os: string, browser: string, version: string];
export namespace Browsers {
    function ubuntu(browser: string, version?: string): BrowserTuple;
    function macOS(browser: string, version?: string): BrowserTuple;
    function baileys(browser: string, version?: string): BrowserTuple;
    function windows(browser: string, version?: string): BrowserTuple;
    function android(browser: string, version?: string): BrowserTuple;
    function appropriate(browser?: string): BrowserTuple;
}
export function isAndroidBrowser(browser: unknown): boolean;
export function sanitizeBrowser(browser: unknown): BrowserTuple;
export function getPlatformId(browser: any): string;
