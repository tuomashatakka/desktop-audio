import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDriveFinder, mountPoints, parseMountInfo, parseMountList } from '../../src/workers/drives'


describe('where drives begin', () => {
  it('is read from what Linux says', () => {
    expect([ ...parseMountInfo([
      '23 1 259:2 / / rw,relatime shared:1 - ext4 /dev/nvme0n1p2 rw',
      '40 23 0:33 / /mnt/my\\040nas rw,relatime shared:20 - nfs4 server:/export rw,vers=4.2',
      '41 23 0:34 / /media/stick rw - exfat /dev/sda1 rw',
      '42 23 0:35 / /home/me/remote rw - fuse.sshfs me@there: rw',
      '',
    ].join('\n')) ]).toEqual([[ '/', true ], [ '/mnt/my nas', false ], [ '/media/stick', true ], [ '/home/me/remote', false ]])
  })

  it('is read from what macOS says', () => {
    expect([ ...parseMountList([
      '/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)',
      'devfs on /dev (devfs, local, nobrowse)',
      '/dev/disk4s2 on /Volumes/Music on tour (2019) (exfat, local, nodev, nosuid, noowners)',
      '//me@nas._smb._tcp.local/music on /Volumes/music (smbfs, nodev, nosuid, mounted by me)',
      '',
    ].join('\n')) ]).toEqual([[ '/', true ], [ '/dev', true ], [ '/Volumes/Music on tour (2019)', true ], [ '/Volumes/music', false ]])
  })

  it.skipIf(process.platform === 'win32')('is known of this very system', async () => {
    expect((await mountPoints()).get('/')).toBe(true)
  })
})

describe.skipIf(process.platform === 'win32')('finding the drive that something is on', () => {
  let folder = ''

  beforeEach(async () => {
    folder = await realpath(await mkdtemp(path.join(tmpdir(), 'desktop-audio-')))
  })

  afterEach(async () => {
    await rm(folder, { recursive: true })
  })

  const at = (...names: readonly string[]) =>
    path.join(folder, ...names)

  it('follows the links on the way there, and none on a drive that may not answer', async () => {
    await Promise.all([ mkdir(at('nas', 'Music'), { recursive: true }), mkdir(at('stick')), mkdir(at('here')) ])
    await symlink(at('nas'), at('a'))
    await symlink('a/Music', at('b'))
    await symlink(at('stick'), at('nas', 'Music', 'on'))
    await symlink(at('nas'), at('stick', 'back'))

    const find = createDriveFinder(new Map([[ '/', true ], [ at('nas'), false ], [ at('stick'), true ]]))
    expect(await Promise.all([
      at('here', '1.mp3'), at('b', '1.mp3'), at('a'), at('stick', 'x', '1.mp3'), at('stick', 'back', '1.mp3'), at('b', 'on', '1.mp3'),
    ].map(find))).toEqual([ '/', at('nas'), at('nas'), at('stick'), at('nas'), at('nas') ])
  })

  it('comes to an end with links that lead to each other', async () => {
    await symlink(at('two'), at('one'))
    await symlink(at('one'), at('two'))

    const find = createDriveFinder(new Map([[ '/', true ]]))
    expect(await Promise.all([ at('one', '1.mp3'), at('two'), at('one') ].map(find))).toEqual([ '/', '/', '/' ])
  })
})
