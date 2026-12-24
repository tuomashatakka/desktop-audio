/** Whether something that was thrown goes by `name`, whichever realm it is from. */
export const isNamed = (error: unknown, name: string): boolean =>
  typeof error === 'object' && error !== null && 'name' in error && error.name === name
