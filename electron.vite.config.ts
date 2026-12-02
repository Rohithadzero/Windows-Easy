import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          // conversion engine runs in its own Electron utilityProcess
          engineWorker: resolve(__dirname, 'src/main/engine/worker.ts'),
          // screen snapshots for the dock's glass, off the main thread
          captureWorker: resolve(__dirname, 'src/main/capture/worker.ts')
        }
      }
    },
    resolve: { alias: { '@shared': resolve(__dirname, 'src/shared') } }
  },
  preload: {
    resolve: { alias: { '@shared': resolve(__dirname, 'src/shared') } }
  },
  renderer: {
    plugins: [react()],
    resolve: { alias: { '@shared': resolve(__dirname, 'src/shared') } },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          dock: resolve(__dirname, 'src/renderer/dock.html'),
          qr: resolve(__dirname, 'src/renderer/qr.html')
        }
      }
    }
  }
})
