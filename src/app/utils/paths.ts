/**
 * Paths, as opaque strings that nest.
 *
 * The scanner reports whatever the host writes, so `\` and `/` both end a
 * folder, and nothing here ever *builds* a path by joining: every folder is a
 * slice of a path that came off a disk, which is what lets one be compared with
 * another on any platform.
 */

const SEPARATOR = /[/\\]/

function isSeparator (character: string): boolean {
  return character === '/' || character === '\\'
}

/** `/music/` and `/music` name the same folder. */
function withoutTrailingSeparator (folder: string): string {
  return folder.replace(/[/\\]+$/, '')
}

/** What every path beneath a folder begins with, and that of no folder beside it. */
export function prefixOf (folder: string): string {
  return withoutTrailingSeparator(folder) + (SEPARATOR.exec(folder)?.[0] ?? '/')
}

/**
 * Whether `path` is `folder` or somewhere beneath it — never a sibling that
 * merely shares a prefix, which is what the separator check is for:
 * `/music/live sets` is not inside `/music/live`.
 */
export function isWithin (path: string, folder: string): boolean {
  const base = withoutTrailingSeparator(folder)
  return path === folder ||
    path.startsWith(base) && (path.length === base.length || isSeparator(path.charAt(base.length)))
}

/** True when `path` falls under any of `folders`. Vacuously false for none. */
export function isWithinAny (path: string, folders: readonly string[]): boolean {
  return folders.some(folder =>
    isWithin(path, folder))
}

/** The last segment: a file's name, or a folder's. */
export function basename (path: string): string {
  return path.split(SEPARATOR).filter(Boolean)
    .at(-1) ?? path
}

/** The folder holding `path`. */
export function parentDir (path: string): string {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return index > 0 ? path.slice(0, index) : '/'
}

/**
 * Every folder from `root` down to `path`, both included, outermost first:
 * `/music`, `/music/rock`, `/music/rock/live`. Empty when `path` is not inside.
 */
export function foldersBetween (root: string, path: string): readonly string[] {
  if (!isWithin(path, root))
    return []

  const folders = [ root ]
  for (let i = withoutTrailingSeparator(root).length + 1; i <= path.length; i++)
    if (i === path.length || isSeparator(path.charAt(i)))
      folders.push(path.slice(0, i))

  return folders.filter((folder, i) =>
    folder !== folders[i - 1])
}

/** The most specific of `roots` that contains `path`, or `null`. */
export function rootOf (path: string, roots: readonly string[]): string | null {
  return roots
    .filter(root =>
      isWithin(path, root))
    .sort((a, b) =>
      b.length - a.length)[0] ?? null
}

/**
 * The roots that were configured before and are not any more.
 *
 * `null` means "nothing known yet" — the first run, before settings are final —
 * and yields no removals. That is what keeps an unanswered question from ever
 * being mistaken for the user deleting every folder they had.
 */
export function removedRoots (
  previous: readonly string[] | null,
  current: readonly string[]
): string[] {
  return (previous ?? []).filter(root =>
    !current.includes(root))
}
