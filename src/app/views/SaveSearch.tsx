import { useState } from 'react'
import { useLibrary, useUI } from '../contexts'
import { Button, PromptDialog } from '../components/atomic'
import { withinFolder } from '../services/savedSearches'


/** Keeps what is being searched for as a list, for as long as it is the library that is searched. */
export function SaveSearch () {
  const { searchQuery, setSearchQuery, saveSearch }                                                 = useLibrary()
  const { selectedFolderPath: folder, selectedList, selectedPlaylistId, selectedGroup, selectList } = useUI()
  const [ isAsking, setIsAsking ]                                                                   = useState(false)

  const query     = searchQuery.trim()
  const isLibrary = !selectedList && !selectedPlaylistId && !selectedGroup
  // There is no way to write a quote within quotes.
  const isKeepable = query !== '' && isLibrary && !folder?.includes('"')

  return <>
    {isKeepable &&
      <Button
        type='button'
        variant='ghost'
        size='sm'
        onClick={ () =>
          setIsAsking(true) }>
        Save search
      </Button>
    }

    <PromptDialog
      open={ isAsking }
      title='Save search'
      placeholder='Name'
      initial={ query }
      onConfirm={ name => {
        selectList(saveSearch(name, withinFolder(query, folder)))
        setSearchQuery('')
      } }
      onClose={ () =>
        setIsAsking(false) } />
  </>
}
