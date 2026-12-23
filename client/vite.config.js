import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The API runs separately (`server/`, port 5000 by default). Proxying `/api` keeps the browser on
// one origin in development, which is what lets the session cookie be `SameSite=Lax` and `HttpOnly`
// in production too. `VITE_API_PROXY_TARGET` overrides the target when the API runs elsewhere.
const proxyTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:5000'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: proxyTarget, changeOrigin: false },
    },
  },
})
