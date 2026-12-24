/** Console output from the main process, tagged so it reads apart from Chromium's. */
export const log = {
  info: (message: string) =>
    console.log(`ⓘ [main] ${message}`),
  warn: (message: string) =>
    console.warn(`◬ [main] ${message}`),
  error: (message: string) =>
    console.error(`⨂ [main] ${message}`),
}
