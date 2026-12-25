import { createContext } from 'react'


/**
 * What a popover has to be put into: the dialog it is opened from, for everything outside
 * of a modal one is inert — or the page, where there is none.
 */
export const SurfaceContext = createContext<HTMLElement | null>(null)
