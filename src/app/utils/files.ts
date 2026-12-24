/** Files going in and out of the page, by way of the browser's own dialogs. */

/** Long enough for a fade to end, a download to begin, or the system to fetch a cover. */
const RELEASE_AFTER_MS = 10_000

/** Let go of an object URL that something may only just have been handed. */
export function releaseLater (url: string): void {
  setTimeout(URL.revokeObjectURL, RELEASE_AFTER_MS, url)
}

/** Ask for files; nothing chosen is an empty list. Has to be in answer to a gesture. */
export async function pickFiles (accept: string): Promise<readonly File[]> {
  return await new Promise(resolve => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true, accept })

    input.addEventListener('change', () =>
      resolve([ ...input.files ?? [] ]))
    input.addEventListener('cancel', () =>
      resolve([]))
    input.click()
  })
}

/** Offer `text` as a file to keep. */
export function saveText (name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([ text ], { type }))

  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  releaseLater(url)
}
