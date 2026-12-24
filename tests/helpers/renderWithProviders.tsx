import { render, renderHook } from '@testing-library/react'
import type { RenderHookOptions, RenderOptions } from '@testing-library/react'
import type { ComponentProps, ReactNode } from 'react'
import {
  AudioProvider, LibraryProvider, NowPlayingProvider, SettingsProvider, UIProvider,
} from '../../src/app/contexts'
import { DataProvider, HostProvider } from '../../src/app/data'
import type { DataSource, HostBridge } from '../../src/app/data'
import { fakeData, fakeHost } from './fakeData'


interface ProviderOptions {
  readonly host?: HostBridge
  readonly data?: DataSource

  /** Leave storage as it is, so the app asks where music lives, as on day one. */
  readonly firstRun?: boolean

  /** Slices of the UI context to pin, by way of `UIProvider`'s own `value`. */
  readonly ui?: ComponentProps<typeof UIProvider>['value']
}

/** The whole provider stack in the order `renderer.tsx` mounts it. */
type ProvidersProps = { readonly children: ReactNode }

export function createWrapper ({ host = fakeHost(), data = fakeData(), firstRun = false, ui }: ProviderOptions = {}) {
  if (!firstRun && localStorage.getItem('desktop-audio-settings') === null)
    localStorage.setItem('desktop-audio-settings', '{}')

  return function Providers ({ children }: ProvidersProps) {
    return <HostProvider value={ host }>
      <DataProvider value={ data }>
        <SettingsProvider>
          <UIProvider value={ ui }>
            <LibraryProvider>
              <AudioProvider>
                <NowPlayingProvider>{children}</NowPlayingProvider>
              </AudioProvider>
            </LibraryProvider>
          </UIProvider>
        </SettingsProvider>
      </DataProvider>
    </HostProvider>
  }
}

export function renderWithProviders (
  element: ReactNode,
  { host, data, firstRun, ui, ...options }: ProviderOptions & Omit<RenderOptions, 'wrapper'> = {}
) {
  return render(element, { wrapper: createWrapper({ host, data, firstRun, ui }), ...options })
}

export function renderHookWithProviders<Result, Props> (
  hook: (props: Props) => Result,
  { host, data, firstRun, ui, ...options }: ProviderOptions & Omit<RenderHookOptions<Props>, 'wrapper'> = {}
) {
  return renderHook(hook, { wrapper: createWrapper({ host, data, firstRun, ui }), ...options })
}
