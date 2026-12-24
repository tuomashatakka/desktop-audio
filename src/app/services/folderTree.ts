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


/** One immediate subfolder of the browsed location. */
export interface FolderRow {
  readonly path:       string
  readonly name:       string
  readonly trackCount: number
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

/**
 * Build the tree of folders under `roots` that hold any of `tracks`.
 *
 * Works on the set of distinct folders, not on tracks: a library is thousands
 * of files in a few hundred places. `open` is `null` for the first tree of a
 * session, where only the roots start open.
 */
export function buildFolderTree (
  roots: readonly string[],
  tracks: readonly Track[],
  open: ReadonlySet<string> | null
): readonly FolderNode[] {
  const places   = new Set(tracks.map(track =>
    parentDir(track.path)))
  const children = new Map<string, Set<string>>()

  for (const root of roots)
    for (const place of places)
      foldersBetween(root, place).reduce((parent, folder) => {
        if (folder !== parent)
          children.set(parent, (children.get(parent) ?? new Set()).add(folder))
        return folder
      }, root)

  const build = (path: string, isRoot: boolean): FolderNode =>
    ({
      id:       path,
      path,
      name:     basename(path),
      expanded: open?.has(path) ?? isRoot,
      children: [ ...children.get(path) ?? [] ]
        .sort((a, b) =>
          compareText(basename(a), basename(b)))
        .map(child =>
          build(child, false)),
    })

  return roots.map(root =>
    build(root, true))
}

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
 * but subfolders still reports what it contains — in one pass over the tracks,
 * since siblings never contain each other.
 */
export function subfolderRows (
  folders: readonly FolderNode[],
  selectedPath: string | null,
  tracks: readonly Track[]
): readonly FolderRow[] {
  const children = selectedPath === null
    ? folders
    : findFolder(folders, selectedPath)?.children ?? []

  const counts = new Map(children.map(child =>
    [ child.path, 0 ]))

  /** Which child each distinct folder belongs to, worked out once per folder. */
  const owners = new Map<string, string | undefined>()

  if (children.length > 0)
    for (const track of tracks) {
      const place = parentDir(track.path)
      if (!owners.has(place))
        owners.set(place, children.find(child =>
          isWithin(place, child.path))?.path)

      const owner = owners.get(place)
      if (owner !== undefined)
        counts.set(owner, (counts.get(owner) ?? 0) + 1)
    }

  return children.map(({ path, name }) =>
    ({ path, name, trackCount: counts.get(path) ?? 0 }))
}
