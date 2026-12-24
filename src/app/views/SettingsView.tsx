import { useEffect, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { useLibrary, useSettings, useUI } from '../contexts'
import type { RepeatMode } from '../contexts'
import { useData, useHost } from '../data'
import { useKeybindings } from '../hooks'
import { useOutputDevices } from '../hooks/useOutputDevices'
import { notify } from '../services/notices'
import { pickFiles, saveText } from '../utils/files'
import { basename } from '../utils/paths'
import {
  ACCENT_SOURCE_LABELS, AMBIENT_BOUNDS, CORNER_STYLE_LABELS, CROSSFADE_BOUNDS, FONT_SCALE_BOUNDS,
  MONO_FONT_LABELS, REPEAT_LABELS, THEME_LABELS, UI_DENSITY_LABELS, UI_FONT_LABELS, VOLUME_BOUNDS,
} from '../services/settings'
import type { Bounds } from '../services/settings'
import type { CustomTheme } from '../utils/theme'
import { formatShortcut, shortcutFromEvent } from '../../keybindings'
import { Button, Icon } from '../components/atomic'


const THEME_COLORS = [
  { key: 'background', label: 'Main background' },
  { key: 'foreground', label: 'Main foreground' },
  { key: 'accent', label: 'Accent' },
] as const

const THEME_INTENSITIES = [
  { key: 'borderIntensity', label: 'Border intensity' },
  { key: 'hoverIntensity', label: 'Hover intensity' },
  { key: 'focusIntensity', label: 'Focus intensity' },
] as const

const SETTINGS_SECTIONS = [
  { id: 'settings-library', label: 'Library' },
  { id: 'settings-appearance', label: 'Appearance' },
  { id: 'settings-playback', label: 'Playback' },
  { id: 'settings-analysis', label: 'Analysis' },
  { id: 'settings-hotkeys', label: 'Hotkeys' },
  { id: 'settings-about', label: 'About' },
] as const

const isMac = typeof navigator !== 'undefined' && (/mac/i).test(navigator.userAgent)

type SectionId = typeof SETTINGS_SECTIONS[number]['id']

// ─── Fields ───────────────────────────────────────────────────────────────────

interface SectionProps {
  readonly id:       SectionId
  readonly children: ReactNode
}

interface CheckboxFieldProps {
  readonly label:     string
  readonly hint?:     string
  readonly checked:   boolean
  readonly disabled?: boolean
  readonly onChange:  (checked: boolean) => void
}

interface SliderFieldProps extends Bounds {
  readonly id:       string
  readonly label:    string
  readonly value:    number
  readonly step:     number
  readonly format:   (value: number) => string
  readonly onChange: (value: number) => void
}

interface ChoiceProps<T extends string> {
  readonly label:    string
  readonly value:    T
  readonly choices:  Readonly<Record<T, string>>
  readonly onChange: (value: T) => void
}

interface ColorFieldProps {
  readonly label:     string
  readonly value:     string
  readonly disabled?: boolean
  readonly onChange:  (value: string) => void
}

const percent = (value: number) =>
  `${Math.round(value * 100)}%`

/** One panel, titled by its entry in the navigation. */
function Section ({ id, children }: SectionProps) {
  return <section id={ id } aria-labelledby={ `${id}-heading` }>
    <h2 id={ `${id}-heading` }>{SETTINGS_SECTIONS.find(section =>
      section.id === id)?.label}
    </h2>

    {children}
  </section>
}

function CheckboxField ({ label, hint, checked, disabled, onChange }: CheckboxFieldProps) {
  return <label className='field checkbox-field'>
    <input
      type='checkbox'
      checked={ checked }
      disabled={ disabled }
      onChange={ event =>
        onChange(event.target.checked) } />

    <span>
      {label}
      {hint && <small>{hint}</small>}
    </span>
  </label>
}

function SliderField ({ id, label, value, min, max, step, format, onChange }: SliderFieldProps) {
  return <label className='field' htmlFor={ id }>
    <span>{label}</span>

    <span className='volume-setting'>
      <input
        id={ id }
        className='slider'
        type='range'
        min={ min }
        max={ max }
        step={ step }
        value={ value }
        onChange={ event =>
          onChange(event.currentTarget.valueAsNumber) } />

      <output className='volume-value' htmlFor={ id }>{format(value)}</output>
    </span>
  </label>
}

const entriesOf = <T extends string>(choices: Readonly<Record<T, string>>) =>
  Object.entries(choices) as [T, string][]

function SelectField<T extends string> ({ label, value, choices, onChange }: ChoiceProps<T>) {
  return <label className='field'>
    <span>{label}</span>

    <select
      value={ value }
      onChange={ event =>
        onChange(event.target.value as T) }>
      {entriesOf(choices).map(([ choice, name ]) =>
        <option key={ choice } value={ choice }>{name}</option>
      )}
    </select>
  </label>
}

function RadioField<T extends string> ({ label, value, choices, onChange }: ChoiceProps<T>) {
  return <fieldset className='field settings-radio-group'>
    <legend>{label}</legend>

    {entriesOf(choices).map(([ choice, name ]) =>
      <label key={ choice } className='radio-option'>
        <input
          type='radio'
          name={ label }
          value={ choice }
          checked={ value === choice }
          onChange={ () =>
            onChange(choice) } />

        <span>{name}</span>
      </label>
    )}
  </fieldset>
}

function ColorField ({ label, value, disabled, onChange }: ColorFieldProps) {
  return <label className='color-field'>
    <span>{label}</span>

    <input
      type='color'
      value={ value }
      disabled={ disabled }
      onChange={ event =>
        onChange(event.target.value) } />

    <span className='color-value'>{value}</span>
  </label>
}

// ─── Sections ─────────────────────────────────────────────────────────────────

function LibrarySettings () {
  const {
    libraryPaths, addLibraryPath, removeLibraryPath, showSubfolders, setShowSubfolders,
    writeTagsToFiles, setWriteTagsToFiles,
  }                                             = useSettings()
  const { columns, toggleColumn, resetColumns } = useUI()
  const { rescan, scanning, scanned }           = useLibrary()
  const { revealFile }                          = useHost()
  const data                                    = useData()

  /** Its tracks go with it, edits and all, so there is a moment to undo it. */
  const removeFolder = (path: string) => {
    removeLibraryPath(path)
    notify({
      message: `Removed “${basename(path)}” from the library`,
      action:  { label:    'Undo',
        onSelect: () =>
          addLibraryPath(path) },
    })
  }

  const addFolder = async () => {
    try {
      const path = await data.addRoot()
      if (path)
        addLibraryPath(path)
    }
    catch (error) {
      notify({ tone: 'error', message: `Could not add that folder — ${String(error)}` })
    }
  }

  return <Section id='settings-library'>
    <p className='section-description'>
      Folders to look for music in. They are watched while the app is open, so
      files you add or remove show up on their own.
    </p>

    {libraryPaths.length === 0
      ? <p className='status-message'>No library folders yet</p>
      : <ul className='path-list'>
        {libraryPaths.map(path =>
          <li key={ path } className='path-item'>
            <span title={ path }>{path}</span>

            <Button
              aria-label={ `Remove ${path}` }
              type='button'
              variant='ghost'
              size='sm'
              onClick={ () =>
                removeFolder(path) }>
              <Icon name='close' />
            </Button>
          </li>
        )}
      </ul>
    }

    <menu className='settings-actions'>
      <li>
        <Button type='button' variant='secondary' onClick={ addFolder }>Add Folder</Button>
      </li>

      <li>
        <Button
          type='button'
          variant='ghost'
          disabled={ scanning || libraryPaths.length === 0 }
          onClick={ rescan }>
          {scanning ? `Scanning… ${scanned > 0 ? scanned.toLocaleString() : ''}` : 'Rescan now'}
        </Button>
      </li>
    </menu>

    <CheckboxField label='Show subfolders in the track list' checked={ showSubfolders } onChange={ setShowSubfolders } />

    {/* Only a host that can reach the file system has files to write to. */}
    {revealFile &&
      <CheckboxField
        label='Write tag edits into the audio files'
        hint='Off, edits live in this app’s library and the files stay as they are.'
        checked={ writeTagsToFiles }
        onChange={ setWriteTagsToFiles } />
    }

    <fieldset className='field settings-columns'>
      <legend>Track list columns</legend>

      <p className='section-description'>
        The same list the track table&apos;s header offers on right-click.
        Title, artwork and the row number are always shown.
      </p>

      {columns.map(column =>
        <CheckboxField
          key={ column.key }
          label={ column.name ?? column.label }
          checked={ column.visible }
          disabled={ column.fixed }
          onChange={ () =>
            toggleColumn(column.key) } />
      )}

      <Button type='button' variant='secondary' onClick={ resetColumns }>Reset Columns</Button>
    </fieldset>
  </Section>
}

/** Three colours and three intensities; everything else is derived from them. */
function ThemeEditor () {
  const { customTheme, setCustomTheme, exportTheme, importTheme } = useSettings()
  const current                                                   = customTheme ?? exportTheme()

  const edit = (change: Partial<CustomTheme>) =>
    setCustomTheme({ ...current, ...change })

  const saveFile = () =>
    saveText(`${current.name || 'custom-theme'}.json`, JSON.stringify(current, null, 2), 'application/json')

  const loadFile = async () => {
    const [ file ] = await pickFiles('application/json,.json')
    if (!file)
      return

    try {
      importTheme(JSON.parse(await file.text()) as CustomTheme)
    }
    catch {
      notify({ tone: 'error', message: `${file.name} is not a theme file` })
    }
  }

  return <section className='theme-editor' aria-labelledby='custom-theme-heading'>
    <h3 id='custom-theme-heading'>Custom theme</h3>

    <fieldset className='theme-control-group color-grid'>
      <legend>Base colours</legend>

      {THEME_COLORS.map(({ key, label }) =>
        <ColorField
          key={ key }
          label={ label }
          value={ current[key] }
          onChange={ value =>
            edit({ [key]: value }) } />
      )}
    </fieldset>

    <fieldset className='theme-control-group intensity-grid'>
      <legend>Derived interaction palette</legend>

      {THEME_INTENSITIES.map(({ key, label }) =>
        <SliderField
          key={ key }
          id={ `custom-theme-${key}` }
          label={ label }
          value={ current[key] }
          min={ 0 }
          max={ 1 }
          step={ 0.05 }
          format={ percent }
          onChange={ value =>
            edit({ [key]: value }) } />
      )}
    </fieldset>

    <p className='section-description'>
      Raised surfaces, muted text, borders, hover colours and focus rings
      are calculated from these six controls.
    </p>

    <menu className='settings-actions'>
      <li>
        <Button type='button' variant='secondary' size='sm' onClick={ saveFile }>Export</Button>
      </li>

      <li>
        <Button type='button' variant='secondary' size='sm' onClick={ loadFile }>Import</Button>
      </li>
    </menu>
  </section>
}

function AppearanceSettings () {
  const {
    theme, setTheme, uiFont, setUiFont, fontScale, setFontScale, monoFont, setMonoFont,
    accentSource, setAccentSource, ambientStrength, setAmbientStrength, uiDensity, setUiDensity,
    cornerStyle, setCornerStyle, accentDark, accentLight, setAccent, miniOnTop, setMiniOnTop,
  }                    = useSettings()
  const { setOnTop }   = useHost()
  const followsArtwork = accentSource === 'artwork'

  return <Section id='settings-appearance'>
    <SelectField label='Theme' value={ theme } choices={ THEME_LABELS } onChange={ setTheme } />
    {theme === 'custom' && <ThemeEditor />}
    <SelectField label='UI Font' value={ uiFont } choices={ UI_FONT_LABELS } onChange={ setUiFont } />

    <p className='section-description'>
      Poppins and Helvetica are used only if they are installed on this system.
      The rest come with the app.
    </p>

    <SliderField
      id='settings-font-scale'
      label='Font Size'
      value={ fontScale }
      step={ 0.05 }
      format={ percent }
      { ...FONT_SCALE_BOUNDS }
      onChange={ setFontScale } />

    <RadioField label='Monospace Font' value={ monoFont } choices={ MONO_FONT_LABELS } onChange={ setMonoFont } />
    <RadioField label='Accent Source' value={ accentSource } choices={ ACCENT_SOURCE_LABELS } onChange={ setAccentSource } />

    {/* Two swatches, not one: an accent tuned for a near-black surface
          rarely holds up on a light one, and vice versa. */}
    <fieldset className='field accent-picker' data-disabled={ followsArtwork || undefined }>
      <legend>Accent Colour</legend>

      <ColorField
        label='Dark theme'
        value={ accentDark }
        disabled={ followsArtwork }
        onChange={ color =>
          setAccent('dark', color) } />

      <ColorField
        label='Light theme'
        value={ accentLight }
        disabled={ followsArtwork }
        onChange={ color =>
          setAccent('light', color) } />

      <p className='section-description'>
        {followsArtwork
          ? 'Accent follows the playing track\'s artwork.'
          : 'Pick a custom accent for each built-in theme.'}
      </p>
    </fieldset>

    <SliderField
      id='settings-ambient-strength'
      label='Ambient Strength'
      value={ ambientStrength }
      step={ 0.05 }
      format={ percent }
      { ...AMBIENT_BOUNDS }
      onChange={ setAmbientStrength } />

    <RadioField label='Interface Spacing' value={ uiDensity } choices={ UI_DENSITY_LABELS } onChange={ setUiDensity } />
    <RadioField label='Corner Style' value={ cornerStyle } choices={ CORNER_STYLE_LABELS } onChange={ setCornerStyle } />

    {setOnTop &&
      <CheckboxField
        label='Keep the small player above other windows'
        hint='Only while the window is shrunk to the player.'
        checked={ miniOnTop }
        onChange={ setMiniOnTop } />
    }
  </Section>
}

/** Which device to play through, where there is a say in that. */
function OutputField () {
  const { output, setOutput } = useSettings()
  const devices               = useOutputDevices() ?? []
  const isGone                = output !== null && !devices.some(({ id }) =>
    id === output.id)

  if (devices.length === 0 && !output)
    return null

  const choices = Object.fromEntries([
    [ '', 'System default' ],
    ...devices.map(({ id, name }) =>
      [ id, name ]),
    ...isGone ? [[ output.id, `${output.name} (not connected)` ]] : [],
  ]) as Record<string, string>

  return <SelectField
    label='Play through'
    value={ output?.id ?? '' }
    choices={ choices }
    onChange={ id =>
      setOutput(devices.find(device =>
        device.id === id) ?? null) } />
}

function PlaybackSettings () {
  const {
    volume, setVolume, repeatMode, setRepeatMode, shuffle, setShuffle, crossfade, setCrossfade,
    openPlayerOnPlay, setOpenPlayerOnPlay, evenVolume, setEvenVolume, carryOn, setCarryOn,
  } = useSettings()

  return <Section id='settings-playback'>
    <OutputField />

    <SliderField
      id='settings-volume'
      label='Volume'
      value={ volume }
      step={ 0.01 }
      format={ percent }
      { ...VOLUME_BOUNDS }
      onChange={ setVolume } />

    <CheckboxField
      label='Play everything about equally loud'
      hint='Loud recordings are turned down and quiet ones up, by how they sound rather than how they peak. A track is measured the first time it comes up.'
      checked={ evenVolume }
      onChange={ setEvenVolume } />

    <SliderField
      id='settings-crossfade'
      label='Crossfade'
      value={ crossfade }
      step={ 1 }
      format={ seconds =>
        seconds === 0 ? 'Off' : `${seconds} s` }
      { ...CROSSFADE_BOUNDS }
      onChange={ setCrossfade } />

    <p className='section-description'>
      Off, tracks run straight into each other with no gap, the way a live
      album or a mix was cut.
    </p>

    <SelectField<RepeatMode> label='Repeat Mode' value={ repeatMode } choices={ REPEAT_LABELS } onChange={ setRepeatMode } />
    <CheckboxField label='Shuffle' checked={ shuffle } onChange={ setShuffle } />
    <CheckboxField label='Open Now Playing when I play something new' checked={ openPlayerOnPlay } onChange={ setOpenPlayerOnPlay } />

    <CheckboxField
      label='Carry on with long tracks where I left them'
      hint='Audiobooks, mixes, concerts: anything of twenty minutes or more.'
      checked={ carryOn }
      onChange={ setCarryOn } />
  </Section>
}

function AnalysisSettings () {
  const {
    showBeatMarkers, setShowBeatMarkers, showChordAnalysis, setShowChordAnalysis,
    showKeyAnalysis, setShowKeyAnalysis, showSpectrumNotes, setShowSpectrumNotes,
  } = useSettings()

  return <Section id='settings-analysis'>
    <p className='section-description'>
      Musical analysis shown in the now-playing analysis view and on the waveform.
    </p>

    <CheckboxField label='Beat markers on waveform' checked={ showBeatMarkers } onChange={ setShowBeatMarkers } />
    <CheckboxField label='Chord analysis' checked={ showChordAnalysis } onChange={ setShowChordAnalysis } />
    <CheckboxField label='Key and tempo analysis' checked={ showKeyAnalysis } onChange={ setShowKeyAnalysis } />
    <CheckboxField label='Note names over the spectrum' checked={ showSpectrumNotes } onChange={ setShowSpectrumNotes } />
  </Section>
}

function HotkeySettings () {
  const { bindings, updateBinding, resetKeybindings } = useKeybindings()
  const [ status, setStatus ]                         = useState('Select a shortcut field, then press the new keys.')

  const record = (id: string, event: KeyboardEvent<HTMLInputElement>) => {
    // Tab still has to get out of the field, or the keyboard is trapped in it.
    if (event.key === 'Tab')
      return

    event.preventDefault()
    event.stopPropagation()

    if (event.key === 'Escape') {
      event.currentTarget.blur()
      return
    }

    const isModified = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
    const clear      = !isModified && (event.key === 'Backspace' || event.key === 'Delete')
    const shortcut   = clear ? '' : shortcutFromEvent(event)
    if (shortcut === null)
      return

    if (!updateBinding(id, shortcut)) {
      setStatus('That shortcut is already assigned.')
      return
    }
    setStatus(clear ? 'Shortcut cleared.' : `Shortcut changed to ${formatShortcut(shortcut, isMac)}.`)
    event.currentTarget.blur()
  }

  return <Section id='settings-hotkeys'>
    <p className='section-description'>
      Focus a shortcut and press its replacement. Backspace or Delete clears it.
      Media keys work without being listed here.
    </p>

    <fieldset className='hotkey-list'>
      <legend className='sr-only'>Keyboard shortcuts</legend>

      {bindings.map(binding =>
        <label key={ binding.id } className='hotkey-field'>
          <span>{binding.label}</span>

          <input
            aria-describedby='shortcut-status'
            type='text'
            readOnly
            value={ formatShortcut(binding.shortcut, isMac) }
            onFocus={ event =>
              event.currentTarget.select() }
            onKeyDown={ event =>
              record(binding.id, event) } />
        </label>
      )}
    </fieldset>

    <output className='hotkey-status' id='shortcut-status' aria-live='polite'>{status}</output>

    <Button type='button' variant='secondary' size='sm' onClick={ resetKeybindings }>
      Reset shortcuts
    </Button>
  </Section>
}

function AboutSettings () {
  const host                    = useHost()
  const { tracks }              = useLibrary()
  const [ version, setVersion ] = useState('')

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Asks the host for its version, which only it knows.
  useEffect(() => {
    host.getVersion().then(setVersion)
      .catch(() => {
        // The name alone will do.
      })
  }, [ host ])

  return <Section id='settings-about'>
    <p>Desktop Audio {version}</p>
    <p>{tracks.length.toLocaleString()} tracks in the library</p>
    <p>Built with Electron + React</p>
  </Section>
}

/** The hash picks one of these permanently mounted panels; see views.css. */
export function SettingsView () {
  return <div className='settings-view'>
    <nav className='settings-nav' aria-label='Settings sections'>
      <ul>
        {SETTINGS_SECTIONS.map(({ id, label }) =>
          <li key={ id }>
            <a href={ `#${id}` }>{label}</a>
          </li>
        )}
      </ul>
    </nav>

    <section className='settings-pane'>
      <LibrarySettings />
      <AppearanceSettings />
      <PlaybackSettings />
      <AnalysisSettings />
      <HotkeySettings />
      <AboutSettings />
    </section>
  </div>
}
