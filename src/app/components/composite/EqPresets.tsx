import { useState } from 'react'
import { useSettings, withEqCurve } from '../../contexts'
import { EQ_PRESETS, isSameCurve } from '../../services/eqPresets'
import type { EqPreset } from '../../services/eqPresets'
import { notify } from '../../services/notices'
import { Icon, IconButton, PromptDialog } from '../atomic'


/** Two may share a name, if one of them came with the app. */
const OWN = 'own:'

const optionsOf = (presets: readonly EqPreset[], prefix = '') =>
  presets.map(({ name }) =>
    <option key={ name } value={ prefix + name }>{name}</option>)

/** Which curve this is, others to put in its place, and a way to keep it for later. */
export function EqPresets () {
  const { dsp, updateDsp, eqPresets, setEqPresets } = useSettings()
  const [ isNaming, setIsNaming ]                   = useState(false)

  const { gains } = dsp.eq
  const matches   = (preset: EqPreset) =>
    isSameCurve(preset.gains, gains)
  const known = EQ_PRESETS.find(matches)
  const own   = known ? undefined : eqPresets.find(matches)

  const choose = (value: string) => {
    const preset = value.startsWith(OWN)
      ? eqPresets.find(({ name }) =>
        OWN + name === value)
      : EQ_PRESETS.find(({ name }) =>
        name === value)
    if (preset)
      updateDsp(settings =>
        withEqCurve(settings, preset.gains))
  }

  const keep = (name: string) =>
    setEqPresets([ ...eqPresets.filter(preset =>
      preset.name !== name), { name, gains }])

  const remove = ({ name }: EqPreset) => {
    setEqPresets(eqPresets.filter(preset =>
      preset.name !== name))
    notify({
      message: `Deleted “${name}”`,
      action:  { label:    'Undo',
        onSelect: () =>
          setEqPresets(eqPresets) },
    })
  }

  return <span className='eq-presets'>
    <select
      aria-label='Equaliser preset'
      value={ known?.name ?? (own ? OWN + own.name : '') }
      onChange={ event =>
        choose(event.target.value) }>
      {!known && !own && <option value=''>As drawn</option>}
      {optionsOf(EQ_PRESETS)}
      {eqPresets.length > 0 && <optgroup label='Yours'>{optionsOf(eqPresets, OWN)}</optgroup>}
    </select>

    {own
      ? <IconButton
        label={ `Delete “${own.name}”` }
        type='button'
        onClick={ () =>
          remove(own) }>
        <Icon name='trash' />
      </IconButton>
      : <IconButton
        label='Save this curve…'
        type='button'
        disabled={ known !== undefined }
        onClick={ () =>
          setIsNaming(true) }>
        <Icon name='add' />
      </IconButton>
    }

    <PromptDialog
      open={ isNaming }
      title='Save curve'
      placeholder='Name…'
      onConfirm={ keep }
      onClose={ () =>
        setIsNaming(false) } />
  </span>
}
