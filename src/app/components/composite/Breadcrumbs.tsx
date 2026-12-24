/**
 * Breadcrumbs — clickable path trail.
 *
 * Renders `nav > ol > li` (the canonical breadcrumb pattern). Every crumb
 * except the last is a real `<button>`; the last carries `aria-current`
 * and is inert text, because you cannot navigate to where you already are.
 *
 * `roots` lets the trail collapse the library root down to its folder name
 * instead of spelling out `/Users/…/Music` one useless segment at a time.
 */
import { basename, foldersBetween, rootOf } from '../../utils/paths'


export interface Crumb {
  readonly label: string

  /** `null` = the library root (clears folder selection). */
  readonly path: string | null
}

interface BreadcrumbsProps {
  readonly path:       string | null
  readonly roots:      readonly string[]
  readonly onNavigate: (path: string | null) => void
  readonly rootLabel?: string
  readonly label?:     string

  /**
   * Crumbs appended after the path, for a scope that isn't a folder — the
   * album or artist drilled into from the grid. The last crumb of the whole
   * trail is the inert one, so passing a trail turns the folder crumbs back
   * into links out of it.
   */
  readonly trail?: readonly Crumb[]
}

export function buildCrumbs (path: string | null, roots: readonly string[], rootLabel: string): readonly Crumb[] {
  const start: Crumb = { label: rootLabel, path: null }
  if (!path)
    return [ start ]

  return [ start, ...foldersBetween(rootOf(path, roots) ?? '', path)
    .filter(Boolean)
    .map(folder =>
      ({ label: basename(folder), path: folder })) ]
}

export function Breadcrumbs ({
  path, roots, onNavigate, rootLabel = 'Library', label = 'Folder', trail = [],
}: BreadcrumbsProps) {
  const crumbs = [ ...buildCrumbs(path, roots, rootLabel), ...trail ]

  return <nav className='breadcrumbs' aria-label={ label }>
    <ol>
      {crumbs.map((crumb, i) =>
        // Keyed by position: a trail crumb and the root can both carry a
        // `null` path, so the path alone is not unique once a trail exists.
        <li key={ `${i}:${crumb.path ?? ''}` }>
          {i === crumbs.length - 1
            ? <span aria-current='page'>{crumb.label}</span>
            : <button
              type='button'
              onClick={ () =>
                onNavigate(crumb.path) }>
              {crumb.label}
            </button>
          }
        </li>
      )}
    </ol>
  </nav>
}
