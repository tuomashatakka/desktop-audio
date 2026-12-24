import fs from 'node:fs/promises'
import path from 'node:path'
import { defineConfig } from 'vite'


/** This file lives in config/vite/, so repo-relative paths climb two levels. */
const projectRoot = path.resolve(__dirname, '..', '..')

/**
 * The main process resolves the window icon as `<__dirname>/../assets/icon.png`,
 * and __dirname is `.vite/build` both in dev and inside the packaged asar. Only
 * `.vite` is copied into the package, so the icon has to live there too.
 */
function emitWindowIcon () {
  return {
    name: 'desktop-audio:emit-window-icon',

    closeBundle: async () => {
      const target = path.resolve(projectRoot, '.vite/assets/icon.png')

      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.copyFile(path.resolve(projectRoot, 'assets/icon-512.png'), target)
    },
  }
}

// https://vitejs.dev/config
export default defineConfig({
  plugins: [ emitWindowIcon() ],
})
