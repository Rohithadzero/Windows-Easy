import { createRoot } from 'react-dom/client'
import { App } from './App'
import '../shared/base.css'
import './app.css'

createRoot(document.getElementById('root')!).render(<App />)
