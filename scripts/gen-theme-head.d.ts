/**
 * Type surface for `scripts/gen-theme-head.js`, imported by
 * `tests/theme-head.test.ts` to verify the generated theme block.
 */
export declare const START: string;
export declare const END: string;
export declare const APP_SHELLS: string[];
export declare function applyThemeHead(html: string): string;
export declare function readShell(rel: string): string;
