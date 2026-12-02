declare module "espeak-ng" {
  export default function synthesize(options: {
    arguments: string[];
    locateFile: (name: string) => string;
  }): Promise<{ FS: {readFile: (path: string) => Uint8Array} }>;
}
