import { createKeybindingStore } from '../../keybindings'
import { readStored, store } from '../utils/storage'


const STORAGE_KEY = 'desktop-audio-keybindings'

/**
 * The app's own bindings. The package they come from knows nothing about where
 * they are kept; this is the one place that says.
 */
export const keybindingStore = createKeybindingStore({
  read: () =>
    readStored(STORAGE_KEY),
  write: value =>
    store(STORAGE_KEY, () =>
      value),
})
