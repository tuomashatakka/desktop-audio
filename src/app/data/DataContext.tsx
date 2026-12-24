import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import type { DataSource } from './DataSource'


const DataContext = createContext<DataSource | null>(null)

interface DataProviderProps {
  readonly value:    DataSource
  readonly children: ReactNode
}

export function DataProvider ({ value, children }: DataProviderProps) {
  return <DataContext.Provider value={ value }>{children}</DataContext.Provider>
}

export function useData (): DataSource {
  const data = useContext(DataContext)
  if (!data)
    throw new Error('useData must be used within a DataProvider')
  return data
}

/**
 * The data source if there is one, `null` otherwise.
 *
 * For consumers whose job is decoration rather than content — album art being
 * the case in hand. A track row renders perfectly well without a cover, so
 * demanding a provider for it would make presentational components untestable
 * in isolation for the sake of a thumbnail. Mirrors `useOptionalSettings`.
 */
export function useOptionalData (): DataSource | null {
  return useContext(DataContext)
}
