import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import { FinderSessionProvider } from './context/FinderSessionContext.jsx'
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
