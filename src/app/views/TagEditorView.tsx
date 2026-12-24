/* eslint-disable react-strict/no-style-prop -- The artwork preview paints the
   track's own image data or its generated cover colour. */
/**
 * TagEditorView — edits the tags of one track, or of several as one.
 *
 * Only what the user *changed* is saved. With several tracks open, a field they
 * disagree on is shown empty and says so, and leaving it alone leaves every one
 * of them alone — which is what makes it safe to select an album and fix
 * nothing but the year.
 *
 * Edits go to the library. They go into the audio files too only if the setting
 * says so; either way the scanner takes them as they are, because an edit never
 * looks to it like a file that changed.
 */
import { useEffect, useMemo, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { messageOf } from '../../shared/errors'
import { useLibrary, useSettings, useUI } from '../contexts'
import type { Track } from '../contexts'
import { useData } from '../data'
import { useArtwork } from '../hooks/useArtwork'
import { useSteps } from '../hooks/useSteps'
import { notify } from '../services/notices'
import { EXTENDED_TAG_FIELDS, PRIMARY_TAG_FIELDS } from '../services/types'
import type { TagField, TrackPatch } from '../services/types'
import { Button, Icon, Input, Rating } from '../components/atomic'
import { STEP } from '../utils/schedule'
import type { Steps } from '../utils/schedule'
import { formatTime, isoDuration } from '../utils/time'


const FIELD_META: Readonly<Record<TagField, TagFieldMeta>> = {
  title:       { label: 'Title', type: 'text' },
  artist:      { label: 'Artist', type: 'text' },
  album:       { label: 'Album', type: 'text' },
  albumArtist: { label: 'Album Artist', type: 'text' },
  year:        { label: 'Year', type: 'number' },
  genre:       { label: 'Genre', type: 'text' },
  trackNumber: { label: 'Track No.', type: 'number' },
  rating:      { label: 'Rating', type: 'rating' },
  composer:    { label: 'Composer', type: 'text' },
  trackTotal:  { label: 'Track Total', type: 'number' },
  discNumber:  { label: 'Disc No.', type: 'number' },
  discTotal:   { label: 'Disc Total', type: 'number' },
  bpm:         { label: 'BPM', type: 'number' },
  publisher:   { label: 'Publisher', type: 'text' },
  copyright:   { label: 'Copyright', type: 'text' },
  isrc:        { label: 'ISRC', type: 'text' },
  encodedBy:   { label: 'Encoded By', type: 'text' },
  language:    { label: 'Language', type: 'text' },
  mood:        { label: 'Mood', type: 'text' },
  grouping:    { label: 'Grouping', type: 'text' },
  comment:     { label: 'Comment', type: 'multiline' },
  lyrics:      { label: 'Lyrics', type: 'multiline' },
}

/** What identifies one track among others; pointless to set for several at once. */
const SINGLE_TRACK_FIELDS: ReadonlySet<TagField> = new Set<TagField>([ 'title', 'trackNumber', 'isrc', 'lyrics' ])

/** The library cannot show a track without these, so they cannot be blanked. */
const REQUIRED_FIELDS: ReadonlySet<TagField> = new Set<TagField>([ 'title', 'artist', 'album' ])

/** Textarea heights: lyrics get a real column, other free text a few lines. */
const LYRICS_ROWS    = 10
const MULTILINE_ROWS = 3

/** How a tag field is presented: its visible label and which control it gets. */
interface TagFieldMeta {
  readonly label: string
  readonly type:  'text' | 'number' | 'multiline' | 'rating'
}

/** Only the fields that have been touched, as what their controls hold. */
type Edits = Partial<Record<TagField, string>>

interface TagInputProps {
  readonly field: TagField

  /** `null` where the tracks being edited disagree. */
  readonly value:      string | null
  readonly autoFocus?: boolean
  readonly onChange:   (field: TagField, value: string) => void
}

interface ArtworkFieldProps {
  readonly src?:    string
  readonly color?:  string
  readonly label:   string
  readonly onPick:  (image: File) => void
  readonly onClear: () => void
}

interface FileInfoProps { readonly track: Track }

interface TagEditorFormProps {
  readonly edited:  Edited
  readonly onClose: () => void
}

interface Selected {
  readonly ids: readonly string[]

  /** `null` until the tracks have been read. */
  readonly trackById: ReadonlyMap<string, Track> | null
}

/** The tracks being edited, and what they have in common. */
interface Edited {
  readonly ids:    readonly string[]
  readonly tracks: readonly Track[]
  readonly shared: ReadonlyMap<TagField, string | null>
  readonly artId?: string
}

/** What several tracks agree on for a field; `null` when they do not. */
function* sharedSteps (tracks: readonly Track[], field: TagField | 'artId'): Steps<string | null> {
  const value = String(tracks[0]?.[field] ?? '')

  for (const [ i, track ] of tracks.entries()) {
    if (String(track[field] ?? '') !== value)
      return null
    if (i % STEP === 0)
      yield
  }
  return value
}

/** Looks up everything about the tracks there is to show, once: they may be a whole library. */
function* editedSteps ({ ids, trackById }: Selected): Steps<Edited | null> {
  if (!trackById)
    return null

  const tracks: Track[] = []
  for (const [ i, id ] of ids.entries()) {
    const track = trackById.get(id)
    if (track)
      tracks.push(track)
    if (i % STEP === 0)
      yield
  }

  const shared = new Map<TagField, string | null>()
  for (const field of Object.keys(FIELD_META) as TagField[])
    shared.set(field, yield* sharedSteps(tracks, field))

  return { ids, tracks, shared, artId: (yield* sharedSteps(tracks, 'artId')) || undefined }
}

/** Empty string means "no tag", not "the number zero" — hence the blank check. */
function parseField (field: TagField, value: string): string | number | undefined {
  const trimmed = value.trim()
  if (!trimmed)
    return undefined

  const { type } = FIELD_META[field]
  if (type === 'text' || type === 'multiline')
    return trimmed

  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : undefined
}

function TagInput ({ field, value, autoFocus, onChange }: TagInputProps) {
  const { label, type } = FIELD_META[field]
  const control         = {
    value:       value ?? '',
    placeholder: value === null ? 'Multiple values' : undefined,
    onChange:    (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange(field, event.target.value),
  }

  // A rating is a fixed 0-5 scale, so it gets a control that says so rather
  // than a number box the user has to guess the range of. `0` clears it.
  if (type === 'rating')
    return <div className='field rating-field'>
      <span>{label}</span>

      <Rating
        legend={ label }
        value={ value ? Number(value) : undefined }
        onChange={ next =>
          onChange(field, next ? String(next) : '') } />
    </div>

  if (type === 'multiline')
    return <label className='field'>
      <span>{label}</span>
      <textarea rows={ field === 'lyrics' ? LYRICS_ROWS : MULTILINE_ROWS } { ...control } />
    </label>

  return <Input
    label={ label }
    type={ type }
    step={ field === 'bpm' ? 'any' : undefined }
    required={ REQUIRED_FIELDS.has(field) && value !== null }
    autoFocus={ autoFocus }
    { ...control } />
}

/** Artwork preview plus its replace/remove controls. */
function ArtworkField ({ src, color, label, onPick, onClear }: ArtworkFieldProps) {
  return <div className='artwork-field'>
    <figure className='art-preview' style={{ backgroundColor: color }}>
      {src
        ? <img src={ src } alt={ label } />
        : <Icon name='music' />
      }
    </figure>

    <menu className='artwork-actions'>
      <li>
        <label className='button secondary sm'>
          {src ? 'Replace' : 'Add artwork'}

          <input
            className='sr-only'
            aria-label='Choose album artwork'
            type='file'
            accept='image/*'
            onChange={ event => {
              const [ file ]            = event.currentTarget.files ?? []
              event.currentTarget.value = ''
              if (file)
                onPick(file)
            } } />
        </label>
      </li>

      <li>
        <Button type='button' variant='ghost' size='sm' disabled={ !src } onClick={ onClear }>Remove</Button>
      </li>
    </menu>
  </div>
}

/** A preview URL for a picked file, released with it. */
function useObjectUrl (file: File | null): string | undefined {
  const [ url, setUrl ] = useState<string | undefined>(undefined)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- An object URL has to be revoked, so its lifetime is an effect's.
  useEffect(() => {
    if (!file)
      return

    const created = URL.createObjectURL(file)
    setUrl(created)
    return () => {
      setUrl(undefined)
      URL.revokeObjectURL(created)
    }
  }, [ file ])

  return url
}

function FileInfo ({ track }: FileInfoProps) {
  const facts: readonly (readonly [ string, React.ReactNode ])[] = [
    [ 'File', track.path ],
    [ 'Format', track.format ],
    [ 'Duration', <time key='duration' dateTime={ isoDuration(track.duration) }>{formatTime(track.duration)}</time> ],
    [ 'Bitrate', track.bitrate && `${Math.round(track.bitrate / 1000)} kbps` ],
    [ 'Sample rate', track.sampleRate && `${track.sampleRate} Hz` ],
    [ 'Channels', track.channels ],
  ]

  return <dl className='file-info'>
    {facts.map(([ term, detail ]) =>
      detail &&
        <div key={ term }>
          <dt>{term}</dt>
          <dd>{detail}</dd>
        </div>
    )}
  </dl>
}

/** What has been typed and picked so far, and how to keep it. */
function useTagEdits ({ tracks, shared }: Edited, onSaved: () => void) {
  const { updateTracks, setArtwork } = useLibrary()
  const { writeTagsToFiles }         = useSettings()
  const [ edits, setEdits ]          = useState<Edits>({})

  /** `undefined` until the cover is touched; `null` to remove it. */
  const [ cover, setCover ]   = useState<File | null | undefined>(undefined)
  const [ saving, setSaving ] = useState(false)

  /**
   * Back to what it was is not an edit. For a field the tracks disagree on that
   * means empty: typing into one and thinking better of it must not blank it on
   * every track.
   */
  const setField = (field: TagField, value: string) =>
    setEdits(({ [field]: _, ...others }) =>
      value === (shared.get(field) ?? '') ? others : { ...others, [field]: value })

  const patch = useMemo<TrackPatch>(() =>
    Object.fromEntries((Object.entries(edits) as [TagField, string][]).map(([ field, value ]) =>
      [ field, parseField(field, value) ])), [ edits ])
  const isPatched = Object.keys(patch).length > 0

  const save = async () => {
    const ids = tracks.map(track =>
      track.id)

    setSaving(true)
    try {
      if (isPatched)
        await updateTracks(ids, patch, writeTagsToFiles)
      if (cover !== undefined)
        await setArtwork(ids, cover, writeTagsToFiles)

      notify({ message: tracks.length > 1
        ? `Saved ${tracks.length} tracks`
        : `Saved “${patch.title ?? tracks[0]?.title ?? ''}”` })
      onSaved()
    }
    catch (error) {
      notify({ tone: 'error', message: `Tags: ${messageOf(error)}` })
      setSaving(false)
    }
  }

  return {
    valueOf: (field: TagField) =>
      edits[field] ?? shared.get(field) ?? null,
    setField,
    cover,
    setCover,
    canSave: !saving && (cover !== undefined || isPatched),
    save,
  }
}

/** The cover the tracks have in common, or the one picked to replace it. */
function useEditedCover (artId: string | undefined, cover: File | null | undefined): string | undefined {
  const stored = useArtwork(artId)
  const picked = useObjectUrl(cover ?? null)

  return cover === null ? undefined : picked ?? stored
}

function TagEditorForm ({ edited, onClose }: TagEditorFormProps) {
  const { tracks, artId }    = edited
  const { writeTagsToFiles } = useSettings()
  const [ first ]            = tracks
  const isBatch              = tracks.length > 1

  const { valueOf, setField, cover, setCover, canSave, save } = useTagEdits(edited, onClose)
  const art                                                   = useEditedCover(artId, cover)

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void save()
  }

  const inputsFor = (fields: readonly TagField[]) =>
    fields
      .filter(field =>
        !isBatch || !SINGLE_TRACK_FIELDS.has(field))
      .map(field =>
        <TagInput
          key={ field }
          field={ field }
          value={ valueOf(field) }
          autoFocus={ field === 'title' }
          onChange={ setField } />)

  return <article className='tag-editor-view'>
    <header className='tag-editor-header'>
      <h2>{isBatch ? `Edit ${tracks.length} tracks` : 'Edit Tags'}</h2>
    </header>

    <form onSubmit={ handleSubmit }>
      <div className='editor-layout'>
        <ArtworkField
          src={ art }
          color={ first?.coverColor }
          label={ `Album artwork for ${first?.album ?? ''}` }
          onPick={ setCover }
          onClear={ () =>
            setCover(null) } />

        <section className='form-stack'>
          <fieldset className='form-stack'>
            <legend className='sr-only'>Tags</legend>
            {inputsFor(PRIMARY_TAG_FIELDS)}

            <details className='tag-extended'>
              <summary>
                <Icon name='chevron-right' />
                More tags
              </summary>

              <div className='form-stack'>{inputsFor(EXTENDED_TAG_FIELDS)}</div>
            </details>
          </fieldset>

          {!isBatch && first && <FileInfo track={ first } />}
        </section>
      </div>

      <footer className='footer-actions'>
        <p className='status-note'>
          {writeTagsToFiles
            ? 'Saves to the library and into the audio files'
            : 'Saves to the library; the files stay as they are'}
        </p>

        <Button type='button' variant='ghost' onClick={ onClose }>Cancel</Button>
        <Button type='submit' variant='primary' disabled={ !canSave }>Save Changes</Button>
      </footer>
    </form>
  </article>
}

/** The tracks being edited, with one alone read in full so its lyrics are there. */
function useEdited (): Edited | null {
  const { editingTrackIds } = useUI()
  const { trackById }       = useLibrary()
  const data                = useData()
  const [ full, setFull ]   = useState<{ readonly id: string; readonly track: Track | null } | null>(null)
  const onlyId              = editingTrackIds.length === 1 ? editingTrackIds[0] : undefined

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Reads the full row asynchronously; list rows leave the lyrics out.
  useEffect(() => {
    if (!onlyId)
      return

    let live = true
    data.readTrack(onlyId)
      .catch(() =>
        null)
      .then(row => {
        if (live)
          setFull({ id: onlyId, track: row ?? trackById.get(onlyId) ?? null })
      })
    return () => {
      live = false
    }
    // The track is read as it was when the editor opened; nothing that happens
    // to the library meanwhile may change what is under the user's cursor.
  }, [ data, onlyId ])

  const input = useMemo<Selected>(() =>
    ({
      ids:       editingTrackIds,
      trackById: onlyId
        ? full?.id === onlyId ? new Map(full.track ? [[ onlyId, full.track ]] : []) : null
        : trackById,
    }), [ onlyId, full, editingTrackIds, trackById ])
  const edited = useSteps(editedSteps, { input, size: editingTrackIds.length, kind: '' })

  // What is still there may be from the last time.
  return edited?.ids === editingTrackIds ? edited : null
}

export function TagEditorView () {
  const { closeOverlay } = useUI()
  const edited           = useEdited()

  if (edited === null)
    return <article className='tag-editor-view' aria-busy='true' />

  if (edited.tracks.length === 0)
    return <article className='tag-editor-view empty-state'>
      <p>No track selected</p>
    </article>

  return <TagEditorForm edited={ edited } onClose={ closeOverlay } />
}
