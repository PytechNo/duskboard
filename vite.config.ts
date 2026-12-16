import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

// The seeded offline copy (dist/, for the browser tests) opens on src/seed.ts; the shareable build (site/) opens empty.
export default defineConfig(({ mode }) => ({
  build: { outDir: mode === 'seeded' ? 'dist' : 'site' },
  plugins: [react(), viteSingleFile()],
}))
