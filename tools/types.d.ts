declare module "jpeg-js" {
  export interface DecodedJpeg {
    width: number;
    height: number;
    data: Uint8Array;
  }
  export function decode(jpegData: Buffer | Uint8Array, opts?: { useTArray?: boolean }): DecodedJpeg;
}

declare module "bedrock-protocol" {
  export function createServer(options: Record<string, unknown>): any;
  export function createClient(options: Record<string, unknown>): any;
}

declare module "prismarine-nbt" {
  export function parseUncompressed(data: Buffer, format?: "big" | "little" | "littleVarint"): any;
  export function writeUncompressed(value: any, format?: "big" | "little" | "littleVarint"): Buffer;
}
