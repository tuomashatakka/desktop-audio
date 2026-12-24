/* eslint-disable react-strict/no-style-prop -- Where things stand on the graph is measured
   data, shared with the curve they belong to. */

/** The paper the equaliser is drawn on: a line for each of what one counts by, up to ten and then in tens. */
import type { CSSProperties } from 'react'
import { MAX_HZ, MIN_HZ, VIEW_H, VIEW_W, gainY, xOf } from '../../services/eqGraph'


const GRID_HZ = [ 10, 100, 1000, 10_000 ].flatMap(decade =>
  [ 1, 2, 3, 4, 5, 6, 7, 8, 9 ].map(step =>
    decade * step)).filter(hz =>
  hz > MIN_HZ && hz < MAX_HZ)

/** Those with their name under them, and a stronger line. */
const NAMED_HZ: ReadonlyMap<number, string> = new Map([
  [ 50, '50' ], [ 100, '100' ], [ 200, '200' ], [ 500, '500' ],
  [ 1000, '1k' ], [ 2000, '2k' ], [ 5000, '5k' ], [ 10_000, '10k' ],
])

const GRID_DB = [ 12, 6, 0, -6, -12 ]

/** Where something stands on the graph, for the stylesheet. */
export const placeOf = (x: number, y: number) =>
  ({ '--at': (x / VIEW_W).toFixed(4), '--level': (y / VIEW_H).toFixed(4) }) as CSSProperties

export function EqGrid () {
  return <g>
    {GRID_HZ.map(hz =>
      <line
        key={ hz }
        className='eq-grid'
        data-named={ NAMED_HZ.has(hz) || undefined }
        x1={ xOf(hz) }
        y1='0'
        x2={ xOf(hz) }
        y2={ VIEW_H } />
    )}

    {GRID_DB.map(db =>
      <line
        key={ `${db} dB` }
        className='eq-grid'
        data-named={ db === 0 || undefined }
        x1='0'
        y1={ gainY(db) }
        x2={ VIEW_W }
        y2={ gainY(db) } />
    )}
  </g>
}

/** What the lines stand for. Next to the drawing rather than in it, where text would be stretched as that is. */
export function EqScales () {
  return <aside className='eq-scales' aria-hidden='true'>
    {[ ...NAMED_HZ ].map(([ hz, name ]) =>
      <small key={ hz } className='hz' style={ placeOf(xOf(hz), VIEW_H) }>{name}</small>
    )}

    {GRID_DB.map(db =>
      <small key={ `${db} dB` } className='db' style={ placeOf(0, gainY(db)) }>{db > 0 ? `+${db}` : db}</small>
    )}
  </aside>
}
