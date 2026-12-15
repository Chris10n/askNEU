import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Local dev targets a local API by default (npm run dev on :3000, needs a
// real DATABASE_URL). The kiosk fleet talks to production, so the TV page
// must poll the SAME API the devkit uses — otherwise it sits on
// RECONNECTING while answers land in the deployed database. Point the
// frontend at production with e.g. (PowerShell):
//   $env:ASKNEU_API_TARGET = 'https://askneu-kiosk.vercel.app'
//   npm run dev:frontend
const apiTarget = process.env.ASKNEU_API_TARGET ?? 'http://localhost:3000'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (request) => {
            request.setHeader('origin', apiTarget)
            request.setHeader('referer', `${apiTarget}/`)
          })
        },
      },
    },
  },
})
