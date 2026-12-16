import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin(), { name: 'desktop-layer', buildStart() {
      if (process.platform === 'win32') execFileSync(resolve(process.env.SystemRoot!, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
        ['/nologo', '/target:winexe', '/out:' + resolve('build/widget-layer.exe'), resolve('scripts/widget-layer.cs')], { windowsHide: true, stdio:'inherit' })
    }}],
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts'), 'lecture-worker': resolve(__dirname, 'src/main/lectures/worker.ts') }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts'), widget: resolve(__dirname, 'src/preload/widget.ts') }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: {
      alias: { '@': resolve(__dirname, 'src/renderer/src') }
    },
    plugins: [react()],
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/renderer/index.html'), widget: resolve(__dirname, 'src/renderer/widget.html') }
      }
    }
  }
})
