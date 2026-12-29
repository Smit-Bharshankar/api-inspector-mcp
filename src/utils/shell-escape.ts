/** Quote one value for a POSIX sh/Bash command using single quotes. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
