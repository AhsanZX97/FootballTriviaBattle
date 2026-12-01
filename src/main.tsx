import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { isNative } from './services/platform'
import { initAnalytics } from './services/analytics'
import { consent } from './services/consent'
import './index.css'
import App from './App.tsx'

function render() {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

if (isNative) {
  // Native-only styles and behaviour hang off this class; never added on web.
  document.documentElement.classList.add('native')
  // Hydrate durable storage and set up the shell before the first paint, then
  // reveal by hiding the splash. The web path renders synchronously, unchanged.
  void import('./services/native').then(async ({ initNative, hideSplash }) => {
    await initNative()
    // Strictly after initNative: it hydrates Capacitor Preferences into
    // localStorage, and the install id is read from there. Starting analytics
    // any earlier would read an empty store and mint a fresh id every launch.
    initAnalytics()
    render()
    hideSplash()
    // After the splash, so the consent form (where one is owed) can be seen.
    void consent.gather()
  })
} else {
  initAnalytics()
  render()
}
