/** A system that says that drives begin where a test wants them to. */
import { mkdir, realpath } from 'node:fs/promises'
import { afterEach } from 'vitest'


let mounted: readonly string[] = []

type Drives = typeof import('../../src/workers/drives')

/** For `vi.mock('…/workers/drives')`. What is mounted are drives on the network. */
export function withMounts (real: Drives): Drives {
  const table = async () =>
    new Map([[ '/', true ], ...mounted.map(folder =>
      [ folder, false ] as const) ])
  return { ...real, mountPoints: table, boundPoints: table }
}

/** Has a drive begin at a folder, which the system knows by its real name. Windows may have a short one for it, too. */
export async function plugIn (folder: string): Promise<void> {
  await mkdir(folder, { recursive: true })
  mounted = [ ...mounted, folder, await realpath(folder) ]
}

export function unplugAll (): void {
  mounted = []
}

afterEach(unplugAll)
