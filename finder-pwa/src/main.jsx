import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import { FinderSessionProvider } from './context/FinderSessionContext.jsx'
import { registerPWA } from './registerPWA.js'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <FinderSessionProvider>
        <App />
      </FinderSessionProvider>
    </BrowserRouter>
  </React.StrictMode>
)

// Register the service worker with auto-update-and-reload so bookmarked tabs
// pick up new deploys instead of running a stale precached bundle.
registerPWA()
