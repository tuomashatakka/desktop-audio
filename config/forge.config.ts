import path from 'node:path'
import { FuseV1Options, FuseVersion } from '@electron/fuses'
import { MakerDeb } from '@electron-forge/maker-deb'
import { MakerRpm } from '@electron-forge/maker-rpm'
import { MakerSquirrel } from '@electron-forge/maker-squirrel'
import { MakerZIP } from '@electron-forge/maker-zip'
import { FusesPlugin } from '@electron-forge/plugin-fuses'
import { VitePlugin } from '@electron-forge/plugin-vite'
import type { ForgeConfig } from '@electron-forge/shared-types'


/** This file lives in config/, so every repo-relative path climbs one level. */
const projectRoot = path.join(__dirname, '..')

const icon = path.join(projectRoot, 'assets', 'icon')

const signingIdentity = process.env.MACOS_SIGNING_IDENTITY
const keychain        = process.env.MACOS_KEYCHAIN_PATH
const appleId         = process.env.APPLE_ID
const appleIdPassword = process.env.APPLE_APP_SPECIFIC_PASSWORD
const teamId          = process.env.APPLE_TEAM_ID

/**
 * Fuses mutate Electron's executable, so every macOS build needs a final signing
 * pass. Local and credential-free CI builds use an ad-hoc identity; release CI
 * upgrades to Developer ID signing and notarization when its secrets are set.
 */
const macOsSigning: ForgeConfig['packagerConfig'] = process.platform !== 'darwin'
  ? {}
  : signingIdentity
    ? {
      osxSign: { identity: signingIdentity, ...keychain ? { keychain } : {}},
      ...appleId && appleIdPassword && teamId
        ? { osxNotarize: { appleId, appleIdPassword, teamId }}
        : {},
    }
    : {
      osxSign: {
        identity:           '-',
        identityValidation: false,
        // Ad-hoc components have no shared Team ID, so hardened runtime's
        // library validation would reject Electron Framework at launch.
        optionsForFile:     () => ({ hardenedRuntime: false }),
      },
    }

/** Background threads the main process spawns as `<name>.cjs` beside its bundle. */
const WORKERS = [ 'scanner-worker', 'db-reader', 'db-writer', 'analysis-worker', 'wav-worker' ]

/** What each system calls the files that are to be offered this app to open them with. */
const AUDIO_MIME_TYPES = [
  'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/x-m4b', 'audio/aac', 'audio/flac', 'audio/x-flac', 'audio/wav',
  'audio/x-wav', 'audio/vnd.wave', 'audio/ogg', 'audio/x-vorbis+ogg', 'audio/x-opus+ogg', 'audio/x-flac+ogg',
  'audio/webm', 'audio/aiff', 'audio/x-aiff',
]

const macDocumentTypes = [
  { CFBundleTypeName: 'Audio', CFBundleTypeRole: 'Viewer', LSHandlerRank: 'Alternate', LSItemContentTypes: [ 'public.audio' ]},
  { CFBundleTypeName: 'Ogg Audio', CFBundleTypeRole: 'Viewer', LSHandlerRank: 'Alternate', CFBundleTypeExtensions: [ 'ogg', 'oga', 'opus', 'webm' ]},
]

const linuxPackage = {
  icon:        path.join(projectRoot, 'assets', 'icon-512.png'),
  productName: 'Desktop Audio',
  genericName: 'Music Player',
  categories:  [ 'AudioVideo', 'Audio' ],
  mimeType:    AUDIO_MIME_TYPES,
}

const config: ForgeConfig = {
  // Everything is bundled by Vite and nothing is native, so the plugin's own
  // `ignore` — ship `.vite` and nothing else — is exactly right.
  packagerConfig: {
    asar:            true,
    icon,
    appCategoryType: 'public.app-category.music',
    extendInfo:      { CFBundleDocumentTypes: macDocumentTypes },
    extraResource:   [ path.join(projectRoot, 'resources') ],
    ...macOsSigning,
  },
  makers: [
    new MakerSquirrel({ setupIcon: `${icon}.ico` }),
    new MakerZIP({}, [ 'darwin' ]),
    new MakerRpm({ options: { ...linuxPackage, categories: [ 'AudioVideo', 'Audio' ]}}),
    new MakerDeb({ options: { ...linuxPackage, section: 'sound', categories: [ 'AudioVideo', 'Audio' ]}}),
  ],
  plugins: [
    new VitePlugin({
      build: [
        { entry: 'src/main.ts', config: 'config/vite/main.config.ts', target: 'main' },
        { entry: 'src/preload.ts', config: 'config/vite/preload.config.ts', target: 'preload' },
        ...WORKERS.map(name => ({
          entry:  `src/workers/${name}.ts`,
          config: 'config/vite/worker.config.ts',
          target: 'main' as const,
        })),
      ],
      renderer: [
        { name: 'main_window', config: 'config/vite/renderer.config.ts' },
      ],
    }),
    // Applied at package time, before code signing.
    new FusesPlugin({
      version:                                               FuseVersion.V1,
      [FuseV1Options.RunAsNode]:                             false,
      [FuseV1Options.EnableCookieEncryption]:                true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]:  false,
      [FuseV1Options.EnableNodeCliInspectArguments]:         false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]:                   true,
    }),
  ],
}

export default config
