import type { Keybinding } from './types'


export const DEFAULT_KEYBINDINGS: readonly Keybinding[] = [
  { id: 'play-pause', action: 'play-pause', label: 'Play or pause', shortcut: 'space' },
  { id: 'next-track-letter', action: 'next-track', label: 'Next track (letter)', shortcut: 'n' },
  { id: 'next-track-system', action: 'next-track', label: 'Next track (system)', shortcut: 'mod+arrowright' },
  { id: 'previous-track-letter', action: 'previous-track', label: 'Previous track (letter)', shortcut: 'p' },
  { id: 'previous-track-system', action: 'previous-track', label: 'Previous track (system)', shortcut: 'mod+arrowleft' },
  { id: 'seek-forward', action: 'seek-forward', label: 'Skip forward 10 seconds', shortcut: 'shift+arrowright' },
  { id: 'seek-backward', action: 'seek-backward', label: 'Skip back 10 seconds', shortcut: 'shift+arrowleft' },
  { id: 'slower', action: 'slower', label: 'Slower', shortcut: ',' },
  { id: 'faster', action: 'faster', label: 'Faster', shortcut: '.' },
  { id: 'mark-loop', action: 'mark-loop', label: 'Start, end or stop a loop', shortcut: 'b' },
  { id: 'shuffle', action: 'shuffle', label: 'Toggle shuffle', shortcut: 's' },
  { id: 'search', action: 'search', label: 'Search', shortcut: 'mod+f' },
  { id: 'open-settings', action: 'open-settings', label: 'Open settings', shortcut: 'mod+,' },
  { id: 'edit-tags', action: 'edit-tags', label: 'Edit tags', shortcut: 'mod+i' },
  { id: 'go-back', action: 'go-back', label: 'Back', shortcut: 'alt+arrowleft' },
  { id: 'go-forward', action: 'go-forward', label: 'Forward', shortcut: 'alt+arrowright' },
  { id: 'go-to-playing', action: 'go-to-playing', label: 'Show what is playing in its list', shortcut: 'mod+j' },
  { id: 'open-library', action: 'open-library', label: 'Open library', shortcut: 'mod+l' },
  { id: 'open-player', action: 'open-player', label: 'Open now playing', shortcut: 'mod+p' },
  { id: 'toggle-lyrics', action: 'toggle-lyrics', label: 'Toggle lyrics', shortcut: 'l' },
  { id: 'toggle-sidebar', action: 'toggle-sidebar', label: 'Toggle side menu', shortcut: 'mod+e' },
  { id: 'volume-up', action: 'volume-up', label: 'Volume up', shortcut: 'mod+arrowup' },
  { id: 'volume-down', action: 'volume-down', label: 'Volume down', shortcut: 'mod+arrowdown' },
  { id: 'mute', action: 'mute', label: 'Mute', shortcut: 'm' },
]
