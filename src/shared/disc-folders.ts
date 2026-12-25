/** `CD1`, `Disc 2`, `disk_03 – Live`: but not `CD2004`, nor a record that is called Discovery. */
const DISC_FOLDER = /^(?:cd|dis[ck]|dvd|lp|vinyl)[\s._#-]*(\d{1,2})(?!\d)/i

/** Which disc of a record a folder of this name is, if it is that. */
export function discOfName (folder: string): number | undefined {
  const [ , disc ] = DISC_FOLDER.exec(folder) ?? []
  return disc === undefined ? undefined : Number(disc)
}
