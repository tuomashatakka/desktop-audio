/** The sidebar's sections, in the order they were dragged into. */
import { useState } from 'react'
import type { DragEvent, KeyboardEvent, ReactNode } from 'react'
import { useUI } from '../contexts'
import type { SectionName } from '../contexts'
import { Icon } from '../components/atomic'


/** Private to these headings, so that a section never lands where a track was wanted. */
const SECTION_MIME = 'application/x-desktop-audio-section'

interface Section {
  readonly title:   string
  readonly content: ReactNode
}

interface SidebarSectionsProps {
  readonly sections: Readonly<Record<SectionName, Section>>
}

const isSectionDrag = (event: DragEvent): boolean =>
  event.dataTransfer.types.includes(SECTION_MIME)

/**
 * Each is a native `<details>`, so opening and closing it is the platform's business. Its
 * heading is what it is dragged by; `Alt` with an arrow key moves it as well.
 */
export function SidebarSections ({ sections }: SidebarSectionsProps) {
  const { sectionOrder, moveSection } = useUI()

  // The section one would land before, or `null` for the end.
  const [ target, setTarget ] = useState<SectionName | null | undefined>(undefined)

  const onDragOver = (event: DragEvent<HTMLElement>) => {
    if (!isSectionDrag(event))
      return

    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'

    // Above the middle of one is before it.
    const at = Array.from(event.currentTarget.children).findIndex(section => {
      const { top, height } = section.getBoundingClientRect()
      return event.clientY < top + height / 2
    })
    setTarget(sectionOrder[at] ?? null)
  }

  const onDrop = (event: DragEvent) => {
    if (!isSectionDrag(event) || target === undefined)
      return

    event.preventDefault()
    event.stopPropagation()
    moveSection(event.dataTransfer.getData(SECTION_MIME) as SectionName, target)
    setTarget(undefined)
  }

  const onKeyDown = (event: KeyboardEvent, name: SectionName) => {
    const step = { ArrowUp: -1, ArrowDown: 2 }[event.key]
    const at   = sectionOrder.indexOf(name)
    if (!event.altKey || step === undefined || at + step < 0)
      return

    event.preventDefault()
    event.stopPropagation()
    moveSection(name, sectionOrder[at + step] ?? null)
  }

  return <div
    className='sidebar-sections'
    data-drop-end={ target === null || undefined }
    onDragOver={ onDragOver }
    onDragLeave={ () =>
      setTarget(undefined) }
    onDrop={ onDrop }>
    {sectionOrder.map(name =>
      <details key={ name } data-drop-before={ target === name || undefined } open>
        <summary
          title='Drag to put it somewhere else'
          draggable
          onDragStart={ event => {
            event.dataTransfer.setData(SECTION_MIME, name)
            event.dataTransfer.effectAllowed = 'move'
          } }
          onDragEnd={ () =>
            setTarget(undefined) }
          onKeyDown={ event =>
            onKeyDown(event, name) }>
          <Icon name='chevron-right' />
          {sections[name].title}
        </summary>

        {sections[name].content}
      </details>
    )}
  </div>
}
