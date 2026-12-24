import { defineConfig } from 'vite'


/**
 * Shared config for every worker thread in `src/workers/`.
 *
 * **Do not declare `build.lib` here.** Forge's Vite plugin injects the entry
 * from `config/forge.config.ts` only while the user config leaves it undefined;
 * declaring it opts out wholesale, and since every worker shares this file they
 * would all compile the same entry.
 *
 * Node's builtins are matched by prefix rather than listed. Forge externalises
 * the ones the *building* Node knows about, which on Node 22 does not include
 * `node:sqlite` — while the Electron that runs this always has it.
 */
// https://vitejs.dev/config
export default defineConfig({
  build: {
    rolldownOptions: {
      external: /^node:/,
    },
  },
})
