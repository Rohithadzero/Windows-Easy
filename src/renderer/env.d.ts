/// <reference types="vite/client" />
import type { EasyApi } from '@shared/ipc'

declare global {
  interface Window {
    easy: EasyApi
  }
}
