import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'


/**
 * React's refresh preamble is an inline script, so development needs
 * `unsafe-inline` in the page's policy. Nothing that ships does.
 */
function lockDownScripts (): Plugin {
  return {
    name:  'desktop-audio:lock-down-scripts',
    apply: 'build',

    transformIndexHtml: html =>
      html.replace("script-src 'self' 'unsafe-inline'", "script-src 'self'"),
  }
}

export default defineConfig(async ({ command }) => {
  const isBrowser  = process.env.VITE_BRIDGE === 'browser'
  const isWebBuild = command === 'build' && isBrowser
  const plugins    = [ react(), lockDownScripts() ]

  // mkcert only matters for `bun run dev:web` (VITE_BRIDGE=browser), which
  // serves the renderer to a real browser over HTTPS.
  //
  // It must NOT run under `electron-forge start`: forge also uses command
  // === 'serve' there, but it builds MAIN_WINDOW_VITE_DEV_SERVER_URL with a
  // hardcoded `http://` scheme. mkcert flips the server to HTTPS, so the
  // main process loads http:// against an HTTPS server and the window dies
  // with ERR_EMPTY_RESPONSE.
  if (command === 'serve' && isBrowser) {
    const { default: mkcert } = await import('vite-plugin-mkcert')
    plugins.push(mkcert())
  }

  return {
    plugins,

    // Relative, so the web build works below any path GitHub Pages hosts it at.
    base: './',

    define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0') },

    // `public/` is the landing page. It has nothing to do with the app, and
    // Vite would otherwise copy all of it into every package.
    publicDir: false,

    // Bind dual-stack. Vite's default resolves `localhost` to a single family,
    // while Forge freezes the literal string `http://localhost:<port>` into the
    // main bundle — so whether the window loaded came down to which family
    // Chromium happened to try. `::` accepts IPv4-mapped connections too.
    server: { host: '::' },

    worker: { format: 'es' },

    build: {
      ...isWebBuild ? { outDir: 'dist/web', emptyOutDir: true } : {},
      target:    'chrome146',
      cssTarget: 'chrome146',
    },
  }
})
