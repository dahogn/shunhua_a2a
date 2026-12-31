import { appendFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import sirv from 'sirv'
import { defineConfig, type PreviewServer, type ViteDevServer } from 'vite'

// 文档与工作空间分开路由。未发布的原文应返回 404，避免回落到登录页。
function mountDocs(server: ViteDevServer | PreviewServer) {
  const serve = sirv(fileURLToPath(new URL('../docs/dist', import.meta.url)), {
    dev: true,
    etag: true,
    setHeaders(res, path) {
      if (path.endsWith('.md')) res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
      if (path === '/llms.txt') res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    },
  })
  server.middlewares.use((req, res, next) => {
    const path = req.url?.split('?')[0]
    if (path === '/docs' || path?.startsWith('/docs/') || path === '/llms.txt') {
      serve(req, res)
    } else {
      next()
    }
  })
}

// Vite 收集实际打入 JS 的依赖。源码改编、CSS 和 npm 包缺失的许可原文另随构建附上。
const notices = [
  ['shadcn-admin', './LICENSE'],
  ['Vercel AI Elements', './src/components/ai-elements/LICENSE'],
  ['Apache-2.0', '../licenses/Apache-2.0.txt'],
  ['Tailwind CSS', './node_modules/tailwindcss/LICENSE'],
  ['tw-animate-css', './node_modules/tw-animate-css/LICENSE'],
  [
    'https://github.com/theKashey/react-remove-scroll-bar',
    '../licenses/react-remove-scroll-bar.txt',
  ],
]

export default defineConfig({
  build: { license: { fileName: 'licenses.txt' } },
  plugins: [
    react(),
    {
      name: 'shunhua-attribution',
      apply: 'build',
      async writeBundle({ dir }) {
        if (!dir) throw new Error('未找到静态构建目录')
        const sections = await Promise.all(
          notices.map(async ([name, file]) => {
            const license = await readFile(new URL(file, import.meta.url), 'utf8')
            return '\n## ' + name + '\n\n' + license.trim() + '\n'
          }),
        )
        await appendFile(join(dir, 'licenses.txt'), sections.join(''))
      },
    },
    tailwindcss(),
    { name: 'shunhua-docs', configureServer: mountDocs, configurePreviewServer: mountDocs },
  ],
  optimizeDeps: {
    include: [
      '@xyflow/react',
      '@tisoap/react-flow-smart-edge',
      'honeycomb-grid',
      '@radix-ui/react-popover',
      'cmdk',
    ],
  },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    fs: { deny: ['.env', '.env.*', '**/.env.keys/**', '*.{crt,pem}', '**/.git/**'] },
    host: '127.0.0.1',
    strictPort: true,
    proxy: {
      '^/spaces(?:/|$|\\?)': process.env.API_ORIGIN ?? 'http://127.0.0.1:3000',
      '/api': {
        ws: true,
        target: process.env.API_ORIGIN ?? 'http://127.0.0.1:3000',
        configure(proxy) {
          proxy.on('proxyReq', (outgoing, incoming) => {
            outgoing.setHeader('x-real-ip', incoming.socket.remoteAddress ?? '127.0.0.1')
          })
        },
      },
    },
  },
})
