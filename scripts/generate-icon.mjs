#!/usr/bin/env node
/**
 * Renders `assets/icon.svg` into every icon the packagers ask for.
 *
 * The results are committed, so a build never depends on this having run; run
 * it again when the drawing changes: `bun scripts/generate-icon.mjs`.
 *
 * `.ico` and `.icns` are both just a table of contents in front of a few PNGs,
 * which is little enough to write here rather than to need `iconutil` on a Mac
 * and something else on Windows.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { Resvg } from '@resvg/resvg-js'


const ASSETS = path.join(import.meta.dirname, '..', 'assets')

const PNG_SIZES = [ 16, 32, 48, 64, 128, 256, 512, 1024 ]

const ICO_SIZES = [ 16, 32, 48, 64, 128, 256 ]

/** Apple's four-letter name for each size; the `@2x` ones are named apart. */
const ICNS_TYPES = [
  [ 'ic11', 32 ], [ 'ic12', 64 ], [ 'ic07', 128 ], [ 'ic13', 256 ],
  [ 'ic08', 256 ], [ 'ic14', 512 ], [ 'ic09', 512 ], [ 'ic10', 1024 ],
]

const ICO_HEADER_SIZE = 6
const ICO_ENTRY_SIZE  = 16

const svg  = readFileSync(path.join(ASSETS, 'icon.svg'))
const pngs = new Map(PNG_SIZES.map(size =>
  [ size, new Resvg(svg, { fitTo: { mode: 'width', value: size }}).render()
    .asPng() ]))

function toIco () {
  const header = Buffer.alloc(ICO_HEADER_SIZE + ICO_ENTRY_SIZE * ICO_SIZES.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(ICO_SIZES.length, 4)

  let offset = header.length
  for (const [ i, size ] of ICO_SIZES.entries()) {
    const entry      = ICO_HEADER_SIZE + ICO_ENTRY_SIZE * i
    const { length } = pngs.get(size)

    // One byte each, in which 256 is written as 0.
    header.writeUInt8(size % 256, entry)
    header.writeUInt8(size % 256, entry + 1)
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += length
  }

  return Buffer.concat([ header, ...ICO_SIZES.map(size =>
    pngs.get(size)) ])
}

function chunk (type, content) {
  const header = Buffer.alloc(8)
  header.write(type)
  header.writeUInt32BE(header.length + content.length, 4)
  return Buffer.concat([ header, content ])
}

const toIcns = () =>
  chunk('icns', Buffer.concat(ICNS_TYPES.map(([ type, size ]) =>
    chunk(type, pngs.get(size)))))

for (const [ size, png ] of pngs)
  writeFileSync(path.join(ASSETS, `icon-${size}.png`), png)

writeFileSync(path.join(ASSETS, 'icon.png'), pngs.get(1024))
writeFileSync(path.join(ASSETS, 'icon.ico'), toIco())
writeFileSync(path.join(ASSETS, 'icon.icns'), toIcns())
