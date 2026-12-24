/** A data source and a host that do nothing until a test tells them to. */
import { vi } from 'vitest'
import type { DataEvent, DataListener, DataSource } from '../../src/app/data/DataSource'
import type { HostBridge } from '../../src/app/data/HostBridge'
import { disposable } from '../../src/app/utils/events'


export interface FakeDataSource extends DataSource {
  readonly emit: (event: DataEvent) => void
}

export function fakeData (overrides: Partial<DataSource> = {}): FakeDataSource {
  const listeners = new Set<DataListener>()

  return {
    addRoot:      vi.fn(async () => '/music'),
    load:         vi.fn(),
    scan:         vi.fn(),
    forgetRoots:  vi.fn(async () => {}),
    forgetTracks: vi.fn(async () => {}),
    subscribe:    vi.fn((listener: DataListener) => {
      listeners.add(listener)
      return disposable(() =>
        listeners.delete(listener))
    }),
    openMedia: vi.fn(async (trackId: string) =>
      ({ url: `media://${trackId}`, ...disposable(() => {}) })),
    artworkUrl: vi.fn((artId: string) =>
      `art://${artId}`),
    readTrack:    vi.fn(async () => null),
    updateTracks: vi.fn(async () => {}),
    setArtwork:   vi.fn(async () => ({ artId: null, problem: null })),
    readWaveform: vi.fn(async () => null),
    saveWaveform: vi.fn(async () => {}),
    analyzeTrack: vi.fn(async () => null),
    saveAnalysis: vi.fn(async () => {}),
    ...overrides,

    emit: event => {
      for (const listener of listeners)
        listener(event)
    },
  }
}

export function fakeHost (overrides: Partial<HostBridge> = {}): HostBridge {
  return {
    hasWindowControls: true,
    minimizeWindow:    vi.fn(),
    maximizeWindow:    vi.fn(),
    closeWindow:       vi.fn(),
    setWindowSize:     vi.fn(),
    getMusicDir:       vi.fn(async () => null),
    getVersion:        vi.fn(async () => '0.0.0'),
    ...overrides,
  }
}
