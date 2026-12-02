// Minimal ambient declarations for the Node built-ins used by `tests/`.
//
// The web app itself never touches Node APIs; the unit tests only need to read
// the shared contract fixtures and walk the source tree. Declaring exactly what
// is used keeps the dependency list to the ten packages the brief allows
// (no `@types/node`), while `tsc --noEmit` still type-checks the tests.
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function existsSync(path: string): boolean;
  export function readdirSync(path: string, options?: { withFileTypes?: boolean }): unknown[];
  export function statSync(path: string): { size: number };
}

declare module 'node:path' {
  export function resolve(...segments: string[]): string;
  export function join(...segments: string[]): string;
  export function dirname(path: string): string;
  export function extname(path: string): string;
  export function relative(from: string, to: string): string;
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
}
