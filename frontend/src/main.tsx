import '@fontsource-variable/plus-jakarta-sans'
import '@fontsource-variable/geist-mono'
import '@fontsource-variable/bricolage-grotesque'
import 'leaflet/dist/leaflet.css'
import './index.css'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from './App'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 2, refetchOnWindowFocus: false } },
})

const root = document.getElementById('root')
if (!root) throw new Error('The page is missing its #root element.')

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
)
