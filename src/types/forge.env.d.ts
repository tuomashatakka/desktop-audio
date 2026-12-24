/// <reference types="@electron-forge/plugin-vite/forge-vite-env" />

/** The package version, inlined by `config/vite/renderer.config.ts`. */
declare const __APP_VERSION__: string

declare module '*.css' {
  const content: Record<string, string>

  export default content
}

/** An asset as a `data:` URL, for the main process, which has no page to load it in. */
declare module '*?inline' {
  const url: string

  export default url
}
