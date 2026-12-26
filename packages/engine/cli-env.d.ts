declare module "node:fs" {
  export function readFileSync(fd: number, encoding: string): string;
}

declare module "node:process" {
  export const stdout: { write(chunk: string): boolean };
}

declare module "bun:test" {
  export function test(name: string, fn: () => void): void;
  export function describe(name: string, fn: () => void): void;
  export const expect: {
    (actual: unknown): {
      toBe(expected: unknown): void;
      toEqual(expected: unknown): void;
      toBeNull(): void;
      toContain(expected: string): void;
    };
  };
}
