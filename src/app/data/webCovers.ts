/** Covers that lie next to the music rather than in it, among the files a browser is shown. */
import { coverAmong, isCoverFile } from '../../shared/cover-files'
import { recordFolder } from '../utils/discs'
import { basename, parentDir } from '../utils/paths'


export interface CoverFile {
  readonly path: string
  readonly file: File
}

export class FolderCovers {
  private readonly best = new Map<string, CoverFile>()

  /** Come across a file. `false` if it is none that could be a cover. */
  note (cover: CoverFile): boolean {
    if (!isCoverFile(basename(cover.path)))
      return false

    const folder = parentDir(cover.path)
    const rival  = this.best.get(folder)
    if (!rival || coverAmong([ rival, cover ].map(({ path }) =>
      basename(path))) === basename(cover.path))
      this.best.set(folder, cover)
    return true
  }

  /** What is the cover of a track: in its folder, or for one disc of a record in that of all. */
  of (trackPath: string): CoverFile | undefined {
    return this.best.get(parentDir(trackPath)) ?? this.best.get(recordFolder(trackPath))
  }
}
