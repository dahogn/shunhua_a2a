import { defineConfig } from 'astro/config'
import process from 'node:process'
import { URL } from 'node:url'

export default defineConfig({
  site: new URL(process.env.BETTER_AUTH_URL || 'http://127.0.0.1:5173').origin,
  base: '/docs/',
  outDir: './dist/docs/',
  publicDir: './static',
  trailingSlash: 'always',
  prefetch: false,
  vite: { build: { license: { fileName: 'licenses.txt' } } },
})
