/** A path in Program Files, so not User-writable, of exactly `length` characters. */
export function programFilesPathOfLength(length: number): string {
  const start = 'C:\\Program Files\\';
  const end = '.exe';
  return `${start}${'a'.repeat(length - start.length - end.length)}${end}`;
}
