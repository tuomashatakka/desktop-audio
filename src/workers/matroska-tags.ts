/** Tags in a `.webm`, which is Matroska. */
import { randomBytes } from 'node:crypto'
import { MATROSKA_LEVELS, MATROSKA_NAMES } from '../shared/matroska-names'
import type { Picture } from './artwork-store'
import { bytesOf, element, ID, numberIn, partsOf, textOf } from './ebml'
import type { Part } from './ebml'
import { openMatroska } from './matroska-file'
import { beginsWith, rewrite } from './rewrite'


export interface MatroskaEdit {

  /** Fields to be set, or cleared with nothing. What is not mentioned stays. */
  readonly tags?: Readonly<Record<string, unknown>>

  /** `null` for none. */
  readonly picture?: Picture | null
}

/** Which level of things a tag is about. What does not say is taken to be about the song. */
function levelOf (tag: readonly Part[]): string {
  const targets = tag.find(({ id }) =>
    id === ID.targets)?.body ?? new Uint8Array()
  const value = numberIn(partsOf(targets), ID.targetTypeValue)
  return value === undefined
    ? 'track'
    : Object.keys(MATROSKA_LEVELS).find(level =>
      MATROSKA_LEVELS[level] === value) ?? `${value}`
}

/** The tags there are, without those that go by one of `names`. Whatever else there is stays as it is. */
function tagsWithout (tags: Uint8Array, names: ReadonlySet<string>): Uint8Array[] {
  return partsOf(tags).filter(({ id }) =>
    id === ID.tag)
    .flatMap(({ raw, body }) => {
      const parts = partsOf(body)
      const level = levelOf(parts)
      const kept  = parts.filter(part =>
        part.id !== ID.simpleTag || !names.has(`${level}:${textOf(partsOf(part.body), ID.tagName)}`.toUpperCase()))

      if (kept.length === parts.length)
        return [ raw ]
      return kept.some(({ id }) =>
        id === ID.simpleTag)
        ? [ element(ID.tag, ...kept.map(part =>
          part.raw)) ]
        : []
    })
}

/** What is edited as one line, as the several values that it is. */
const valuesOf = (field: string, value: unknown): readonly string[] =>
  (field === 'genre' || field === 'composer' ? String(value).split(',') : [ String(value) ])
    .map(part =>
      part.trim())
    .filter(Boolean)

/** One tag for each level that something is to be said of. */
function newTags (fields: Readonly<Record<string, unknown>>): Buffer[] {
  const said = Object.entries(fields).flatMap(([ field, value ]) => {
    const [ level = '', name = '' ] = MATROSKA_NAMES[field]?.[0].split(':') ?? []
    return value === undefined || value === null
      ? []
      : valuesOf(field, value).map(text =>
        ({ level, tag: element(ID.simpleTag, element(ID.tagName, name), element(ID.tagString, text)) }))
  })

  return Object.entries(Object.groupBy(said, ({ level }) =>
    level)).map(([ level, tags = [] ]) =>
    element(
      ID.tag,
      element(ID.targets, element(ID.targetTypeValue, bytesOf(MATROSKA_LEVELS[level]!))),
      ...tags.map(({ tag }) =>
        tag)
    ))
}

const attachment = ({ mime, data }: Picture): Buffer =>
  element(
    ID.attachedFile,
    element(ID.fileName, `cover.${mime.split('/')[1]?.replace('jpeg', 'jpg')}`),
    element(ID.fileMimeType, mime),
    element(ID.fileData, data),
    element(ID.fileUid, randomBytes(8))
  )

const isPicture = ({ body }: Part): boolean =>
  textOf(partsOf(body), ID.fileMimeType).startsWith('image/')

/** Whether a file is Matroska, whatever it is called. */
export const isMatroska = async (filePath: string): Promise<boolean> =>
  await beginsWith(filePath, /^\x1a\x45\xdf\xa3/, 4)

export async function editMatroska (filePath: string, { tags, picture }: MatroskaEdit): Promise<void> {
  await rewrite(filePath, async (file, output) => {
    const contents = await openMatroska(file)

    if (tags) {
      const names = new Set(Object.keys(tags).flatMap(field =>
        MATROSKA_NAMES[field] ?? [])
        .map(name =>
          name.toUpperCase()))
      contents.replace(ID.tags, [ ...tagsWithout(await contents.bodyOf(ID.tags), names), ...newTags(tags) ])
      if ('title' in tags)
        await contents.dropTitle()
    }
    if (picture !== undefined) {
      const others = partsOf(await contents.bodyOf(ID.attachments)).filter(part =>
        part.id === ID.attachedFile && !isPicture(part))
      contents.replace(ID.attachments, [ ...others.map(({ raw }) =>
        raw), ...picture ? [ attachment(picture) ] : [] ])
    }

    await contents.write(output)
  })
}
