/**
 * The sidebar's folder tree, derived from where the tracks are.
 *
 * Nothing here is stored: a folder exists because a track is under it. Only
 * which folders are *open* is the user's doing, so rebuilding the tree after a
 * scan is told what was open before and puts it back.
 */
import type { FolderNode, Track } from './types'
import { compareText } from '../utils/order'
import { basename, foldersBetween, isWithin, parentDir } from '../utils/paths'
import { runNow, STEP } from '../utils/schedule'
import type { Steps } from '../utils/schedule'


/** One immediate subfolder of the browsed location. */
export interface FolderRow {
  readonly path:       string
  readonly name:       string
  readonly trackCount: number
}

/** A folder on its way into the tree. */
interface Branch {
  readonly path:     string
  readonly name:     string
  readonly children: Map<string, Branch>

  /** Tracks in it and in everything under it. */
  trackCount: number
}

/** Paths of every open node in `folders`. */
export function openFolders (folders: readonly FolderNode[]): ReadonlySet<string> {
  const open = new Set<string>()

  const visit = (nodes: readonly FolderNode[]) => {
    for (const node of nodes) {
      if (node.expanded)
        open.add(node.path)
      visit(node.children)
    }
  }

  visit(folders)
  return open
}

const branchAt = (path: string): Branch =>
  ({ path, name: basename(path), children: new Map(), trackCount: 0 })

/**
 * Build the tree of folders under `roots` that hold any of `tracks`.
 *
 * Works on the set of distinct folders, not on tracks: a library is thousands
 * of files in a few hundred places. `open` is `null` for the first tree of a
 * session, where only the roots start open.
 */
export function* folderTreeSteps (
  roots: readonly string[],
  tracks: Iterable<Track>,
  open: ReadonlySet<string> | null
): Steps<readonly FolderNode[]> {
  const counts = new Map<string, number>()
  let seen     = 0
  for (const { path } of tracks) {
    const place = parentDir(path)
    counts.set(place, (counts.get(place) ?? 0) + 1)
    if (++seen % STEP === 0)
      yield
  }

  const trees = roots.map(branchAt)
  for (const tree of trees)
    for (const [ place, count ] of counts) {
      let branch = tree
      for (const folder of foldersBetween(tree.path, place)) {
        if (folder !== branch.path) {
          const child = branch.children.get(folder) ?? branchAt(folder)
          branch.children.set(folder, child)
          branch = child
        }
        branch.trackCount += count
      }
      if (++seen % STEP === 0)
        yield
    }

  function* finish ({ path, name, trackCount, children }: Branch, isRoot: boolean): Steps<FolderNode> {
    const sorted                 = [ ...children.values() ].sort((a, b) =>
      compareText(a.name, b.name))
    const finished: FolderNode[] = []
    for (const child of sorted)
      finished.push(yield* finish(child, false))

    yield
    return { id: path, path, name, trackCount, expanded: open?.has(path) ?? isRoot, children: finished }
  }

  const finished: FolderNode[] = []
  for (const tree of trees)
    finished.push(yield* finish(tree, true))
  return finished
}

/** {@link folderTreeSteps} in one go. */
export const buildFolderTree = (
  roots: readonly string[],
  tracks: Iterable<Track>,
  open: ReadonlySet<string> | null
): readonly FolderNode[] =>
  runNow(folderTreeSteps(roots, tracks, open))

/** Rebuild the branch leading to `path`, leaving every other node as it is. */
function mapBranch (
  folders: readonly FolderNode[],
  path: string,
  change: (folder: FolderNode) => FolderNode
): readonly FolderNode[] {
  let changed = false

  const next = folders.map(folder => {
    if (!isWithin(path, folder.path))
      return folder

    const children = folder.path === path
      ? folder.children
      : mapBranch(folder.children, path, change)
    const updated = change(children === folder.children ? folder : { ...folder, children })

    changed ||= updated !== folder
    return updated
  })

  return changed ? next : folders
}

export function toggleFolder (folders: readonly FolderNode[], path: string): readonly FolderNode[] {
  return mapBranch(folders, path, folder =>
    folder.path === path ? { ...folder, expanded: !folder.expanded } : folder)
}

/**
 * Opens every ancestor of `path`, so a folder selected from somewhere else — a
 * breadcrumb, a track-table folder row — is a row you can actually see.
 *
 * **Ancestors only.** The target keeps whatever state it had, and that is the
 * whole correctness argument: a row click both selects a folder and toggles it,
 * so a version of this that also opened the target would undo every collapse
 * the same click had just performed. Returns the same array when there was
 * nothing to open, which is what makes it safe to run on every selection.
 */
export function revealFolder (folders: readonly FolderNode[], path: string): readonly FolderNode[] {
  return mapBranch(folders, path, folder =>
    folder.path === path || folder.expanded ? folder : { ...folder, expanded: true })
}

/** Depth-first search for the node at `path`; `null` when it is not in the tree. */
export function findFolder (folders: readonly FolderNode[], path: string): FolderNode | null {
  const branch = folders.find(folder =>
    isWithin(path, folder.path))

  if (!branch || branch.path === path)
    return branch ?? null
  return findFolder(branch.children, path)
}

/**
 * The rows to list above the tracks for the current location.
 *
 * With no folder selected that is the library roots, which is what makes a
 * multi-root library browsable from the top rather than only from the tree.
 * The count is of everything *under* each child, so a folder holding nothing
 * but subfolders still reports what it contains.
 */
export const subfolderRows = (folders: readonly FolderNode[], selectedPath: string | null): readonly FolderRow[] =>
  (selectedPath === null ? folders : findFolder(folders, selectedPath)?.children ?? []).map(({ path, name, trackCount }) =>
    ({ path, name, trackCount }))
