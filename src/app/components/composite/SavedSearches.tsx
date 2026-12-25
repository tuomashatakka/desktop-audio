import { useState } from 'react'
import type { MouseEvent } from 'react'
import { useAudio, useLibrary, useUI } from '../../contexts'
import type { Track } from '../../contexts'
import { savedSearchSteps } from '../../services/ownLists'
import type { SavedSearch } from '../../services/savedSearches'
import { afterPointerRelease } from '../../utils/events'
import { runInSlices } from '../../utils/schedule'
import { Icon } from '../atomic/Icon'
import { PromptDialog } from '../atomic/PromptDialog'
import { ContextMenu } from './ContextMenu'
import type { MenuState } from './ContextMenu'


const PROMPTS = {
  name:  { title: 'Rename', placeholder: 'Name' },
  query: { title: 'Change search', placeholder: 'What to look for' },
} as const

/** What of which search is being asked for. */
interface Question {
  readonly about:  keyof typeof PROMPTS
  readonly search: SavedSearch
}

/** The searches that were kept, as the lists they are. */
export function SavedSearches () {
  const { tracks, searches, changeSearch, removeSearch } = useLibrary()
  const { selectedList, selectList }                     = useUI()
  const { playQueue, enqueue }                           = useAudio()
  const [ menu, setMenu ]                                = useState<MenuState | null>(null)
  const [ question, setQuestion ]                        = useState<Question | null>(null)

  const withFound = (search: SavedSearch, act: (found: readonly Track[]) => void) =>
    void runInSlices(savedSearchSteps(search, tracks)).then(act)

  const itemsFor = (search: SavedSearch): MenuState['items'] => [
    { label:    'Play',
      icon:     'play',
      onSelect: () =>
        withFound(search, found =>
          playQueue(found)) },
    { label:    'Add to queue',
      icon:     'queue',
      onSelect: () =>
        withFound(search, enqueue) },
    null,
    { label:    'Rename',
      icon:     'edit',
      onSelect: () =>
        setQuestion({ about: 'name', search }) },
    { label:    'Change search…',
      icon:     'search',
      onSelect: () =>
        setQuestion({ about: 'query', search }) },
    null,
    { label:    'Delete',
      icon:     'trash',
      danger:   true,
      onSelect: () => {
        removeSearch(search.id)
        if (selectedList === search.id)
          selectList(null)
      } },
  ]

  const openMenu = (search: SavedSearch, event: MouseEvent) => {
    event.preventDefault()

    const point = { x: event.clientX, y: event.clientY }
    afterPointerRelease(event.buttons, () =>
      setMenu({ items: itemsFor(search), point }))
  }

  return <>
    {searches.length > 0 &&
      <ul className='playlist-list'>
        {searches.map(search =>
          <li key={ search.id }>
            <button
              className={ selectedList === search.id ? 'active' : '' }
              aria-current={ selectedList === search.id || undefined }
              title={ search.query }
              type='button'
              onClick={ () =>
                selectList(search.id) }
              onContextMenu={ event =>
                openMenu(search, event) }>
              <Icon name='search' />
              <span className='name'>{search.name}</span>
            </button>
          </li>
        )}
      </ul>
    }

    <ContextMenu
      menu={ menu }
      onClose={ () =>
        setMenu(null) } />

    <PromptDialog
      open={ question !== null }
      initial={ question?.search[question.about] }
      { ...PROMPTS[question?.about ?? 'name'] }
      onConfirm={ answer =>
        question && changeSearch(question.search.id, { [question.about]: answer }) }
      onClose={ () =>
        setQuestion(null) } />
  </>
}
