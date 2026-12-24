import { describe, expect, it } from 'vitest'
import {
  buildFolderTree, findFolder, openFolders, revealFolder, subfolderRows, toggleFolder,
} from '../../src/app/services/folderTree'
import type { FolderNode } from '../../src/app/services/types'
import { makeTrack } from '../helpers/fixtures'


const tracks = [
  '/music/top.mp3', '/music/rock/one.mp3', '/music/rock/live/two.mp3', '/music/jazz/three.mp3',
].map(path =>
  makeTrack({ path, id: path }))

const tree = buildFolderTree([ '/music' ], tracks, null)

/** The tree as indented names, open ones marked. */
function outline (folders: readonly FolderNode[], depth = 0): string[] {
  return folders.flatMap(folder =>
    [ `${'  '.repeat(depth)}${folder.expanded ? '-' : '+'} ${folder.name}`, ...outline(folder.children, depth + 1) ])
}

describe('buildFolderTree', () => {
  it('nests every folder that holds a track, alphabetically, roots open', () => {
    expect(outline(tree)).toEqual([
      '- music',
      '  + jazz',
      '  + rock',
      '    + live',
    ])
  })

  it('puts back what was open before', () => {
    const open = openFolders(toggleFolder(tree, '/music/rock'))
    expect(outline(buildFolderTree([ '/music' ], tracks, open))).toEqual([
      '- music',
      '  + jazz',
      '  - rock',
      '    + live',
    ])
  })

  it('shows a configured folder with nothing in it', () => {
    expect(outline(buildFolderTree([ '/empty' ], tracks, null))).toEqual([ '- empty' ])
  })

  it('keeps Windows paths apart too', () => {
    const track = makeTrack({ path: 'C:\\Music\\Rock\\a.mp3' })
    expect(outline(buildFolderTree([ 'C:\\Music' ], [ track ], null))).toEqual([ '- Music', '  + Rock' ])
  })
})

describe('opening and closing', () => {
  it('leaves the branches it did not touch as the very same objects', () => {
    const next = toggleFolder(tree, '/music/rock/live')

    expect(next).not.toBe(tree)
    expect(next[0]?.children[0]).toBe(tree[0]?.children[0])
    expect(findFolder(next, '/music/rock/live')?.expanded).toBe(true)
  })

  it('returns the same tree for a path that is not in it', () => {
    expect(toggleFolder(tree, '/elsewhere')).toBe(tree)
  })

  // A row click selects a folder *and* toggles it, so a reveal that opened the
  // target as well would undo every collapse the same click had just made.
  it('reveals a folder by opening its ancestors only', () => {
    const next = revealFolder(tree, '/music/rock/live')

    expect(outline(next)).toEqual([
      '- music',
      '  + jazz',
      '  - rock',
      '    + live',
    ])
    expect(revealFolder(next, '/music/rock/live')).toBe(next)
  })

  it('reaches folders under the filesystem root', () => {
    const slash = buildFolderTree([ '/' ], [ makeTrack({ path: '/deep/down/a.mp3' }) ], null)
    expect(findFolder(revealFolder(slash, '/deep/down'), '/deep')?.expanded).toBe(true)
  })
})

describe('findFolder', () => {
  it('finds a node at any depth, and nothing for an unknown path', () => {
    expect(findFolder(tree, '/music/rock/live')?.name).toBe('live')
    expect(findFolder(tree, '/elsewhere')).toBeNull()
  })
})

describe('subfolderRows', () => {
  const rows = (selected: string | null, from = tracks, folders = tree) =>
    subfolderRows(folders, selected, from).map(({ name, trackCount }) =>
      [ name, trackCount ])

  it('lists the roots when nothing is selected', () => {
    expect(rows(null)).toEqual([[ 'music', 4 ]])
  })

  it('counts everything under each child, and nothing that sits beside them', () => {
    expect(rows('/music')).toEqual([[ 'jazz', 1 ], [ 'rock', 2 ]])
  })

  it('has no rows for a leaf, or for a place that is not in the tree', () => {
    expect(rows('/music/jazz')).toEqual([])
    expect(rows('/elsewhere')).toEqual([])
  })

  it('reports zero for a folder nothing in the list is under', () => {
    expect(rows('/music', tracks.slice(1, 2))).toEqual([[ 'jazz', 0 ], [ 'rock', 1 ]])
  })

  it('does not let a shorter sibling name swallow a longer one', () => {
    const siblings = [ '/music/rock/a.mp3', '/music/rock-live/b.mp3', '/music/rock-live/c.mp3' ].map(path =>
      makeTrack({ path, id: path }))

    expect(rows('/music', siblings, buildFolderTree([ '/music' ], siblings, null)))
      .toEqual([[ 'rock', 1 ], [ 'rock-live', 2 ]])
  })
})
