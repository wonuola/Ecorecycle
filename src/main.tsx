import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, HashRouter } from 'react-router-dom'
import './index.css'
import App from './App.tsx'
import { Toaster } from '@/components/ui/sonner'
import { DEMO } from '@/services/supabase'

// Live site: normal URLs (vercel.json sends every path to index.html).
// Demo / local file: hash URLs so it works without a server.
const Router = DEMO ? HashRouter : BrowserRouter

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Router>
      <App />
      <Toaster richColors position="top-center" closeButton />
    </Router>
  </StrictMode>,
)
