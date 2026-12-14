import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '@fontsource-variable/vazirmatn/wght.css'
import '@fontsource-variable/estedad/wght.css'
import '@fontsource/noto-naskh-arabic/arabic-400.css'
import '@fontsource/noto-naskh-arabic/arabic-500.css'
import '@fontsource/noto-naskh-arabic/arabic-700.css'
import '@fontsource/noto-naskh-arabic/latin-400.css'
import './fonts.css'
import './style.css'
import App from './App'
import CaptionWidget from './views/CaptionWidget'
import DictationIndicator from './views/DictationIndicator'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'

const label = isTauri() ? getCurrentWindow().label : 'main'
document.documentElement.dataset.window = label
const Screen = label === 'captions' ? CaptionWidget : label === 'dictation' ? DictationIndicator : App
createRoot(document.getElementById('app')!).render(<StrictMode><Screen /></StrictMode>)
