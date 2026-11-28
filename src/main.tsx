import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import './styles/liquid-glass.css'
import { App } from './App'
import { preloadEarthRelief } from './lib/earth-relief'

preloadEarthRelief()
const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
