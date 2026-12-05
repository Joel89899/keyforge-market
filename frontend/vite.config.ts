import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// In development the Go API runs on :8081; proxying /api keeps the browser on one origin,
// matching production where the Go server serves both the API and the built frontend.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8081',
    },
  },
})
