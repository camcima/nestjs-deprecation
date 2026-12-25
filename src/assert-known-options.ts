/**
 * Unknown options are almost always misspelled ones. Ignoring them would drop
 * a sunset date or the telemetry listener without a trace, so they are
 * rejected. `known` is keyed by the options type, so an option added there but
 * not here does not compile. `subject` opens the error message.
 */
export function assertKnownOptions<T extends object>(
  options: object,
  known: Record<keyof T, true>,
  subject: string,
): void {
  const unknown = Object.keys(options).filter((key) => !Object.hasOwn(known, key));
  if (unknown.length === 0) return;
  throw new Error(
    `[nestjs-deprecation] ${subject} unknown option${unknown.length > 1 ? 's' : ''} ${quoteAll(unknown)}. Accepted options: ${quoteAll(Object.keys(known))}.`,
  );
}

function quoteAll(names: string[]): string {
  return names.map((name) => `"${name}"`).join(', ');
}
