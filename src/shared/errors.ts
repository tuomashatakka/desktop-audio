/** What went wrong, for a person to read. Anything at all can be thrown. */
export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)
