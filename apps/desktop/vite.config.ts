import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  root: 'apps/desktop',
  plugins: [vue()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { outDir: '../../dist', emptyOutDir: true },
})
