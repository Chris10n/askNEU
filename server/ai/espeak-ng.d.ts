declare module 'espeak-ng' {
  export default function createEspeak(options: { arguments: string[] }): Promise<{
    FS: { readFile(path: string): Uint8Array }
  }>
}
