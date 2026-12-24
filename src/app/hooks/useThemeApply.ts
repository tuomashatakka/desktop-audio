import { useLayoutEffect } from 'react'
import type { ResolvedTheme } from '../services/settings'
import { CUSTOM_THEME_VARIABLES, resolveCustomTheme } from '../utils/theme'
import type { CustomTheme } from '../utils/theme'


/**
 * Puts the theme on the document root: its name as `data-theme`, and a custom
 * one's colours over the tokens.
 */
export function useThemeApply (theme: ResolvedTheme, customTheme: CustomTheme | null): void {
  useLayoutEffect(() => {
    const root = document.documentElement
    root.setAttribute('data-theme', theme)

    for (const variable of CUSTOM_THEME_VARIABLES)
      root.style.removeProperty(variable)

    if (theme === 'custom' && customTheme)
      for (const [ variable, value ] of Object.entries(resolveCustomTheme(customTheme)))
        root.style.setProperty(variable, value)
  }, [ theme, customTheme ])
}
