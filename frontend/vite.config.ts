import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// In development the Go API runs on :8081; proxying /api keeps the browser on one origin,
// matching production where the Go server serves both the API and the built frontend.
// The end-to-end tests point the proxy at their own API with API_URL.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': process.env.API_URL ?? 'http://127.0.0.1:8081',
    },
  },
  test: {
    include: ['src/**/*.test.ts'], // e2e/ belongs to Playwright
  },
})
