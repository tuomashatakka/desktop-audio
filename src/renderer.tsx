import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { BrowserHost, DataProvider, ElectronHost, HostProvider, IpcDataSource, WebFsDataSource } from './app/data'

import './index.css'


const isElectron = Boolean(window.electronAPI)

document.documentElement.dataset.runtime = isElectron ? 'electron' : 'browser'

const host = isElectron ? new ElectronHost() : new BrowserHost()
const data = isElectron ? new IpcDataSource() : new WebFsDataSource()

const container = document.querySelector('.app-root')
if (container)
  createRoot(container).render(
    <HostProvider value={ host }>
      <DataProvider value={ data }>
        <App />
      </DataProvider>
    </HostProvider>
  )

// A browser only lets a page ask for last visit's folders back from inside a
// user gesture, so the first one is where it asks.
if (data instanceof WebFsDataSource)
  document.addEventListener('pointerdown', () => {
    data.resume().catch(console.error)
  }, { once: true })
