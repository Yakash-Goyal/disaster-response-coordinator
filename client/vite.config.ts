import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // During development the React app runs on :5173 and the API on :4000.
    // The proxy forwards API and live-update traffic, so the browser
    // only ever talks to one address.
    proxy: {
      '/api': 'http://localhost:4000',
      '/uploads': 'http://localhost:4000', // photos attached to reports
      '/socket.io': { target: 'http://localhost:4000', ws: true },
    },
  },
})
