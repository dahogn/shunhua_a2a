import { defineConfig } from '@playwright/test'
import { cardUrl, names, origin } from './lab/roles.ts'
import {
  authCard,
  authRpc,
  previewUrl,
  protectedCard,
  extendedRpc,
  businessRpc,
  mediaCard,
  mediaRpc,
  legacyCard,
  legacyRpc,
} from './tests/e2e/card-source.ts'

// 官方 SDK 的 gRPC 工厂使用环境代理。隔离网关的回环流量只走本机。
const bypass = process.env.no_grpc_proxy ?? process.env.no_proxy
process.env.no_grpc_proxy = [
  ...new Set([...(bypass?.split(',') ?? []), '127.0.0.1', 'localhost']),
].join(',')

export default defineConfig({
  testDir: './tests/e2e',
  // 注册用例共享同一个 IP，限制并发以遵守 Better Auth 的注册频率限制。
  workers: 3,
  webServer: process.env.WEB_URL
    ? undefined
    : [
        {
          command:
            'pnpm run setup && pnpm --filter @shunhua/api build && node apps/api/dist/main.js',
          url: 'http://127.0.0.1:3191/api/health',
          env: {
            PORT: '3191',
            GRPC_PORT: '5198',
            BETTER_AUTH_URL: 'http://127.0.0.1:5191',
            TRUSTED_OAUTH_TOKEN_URLS: 'http://127.0.0.1:5261/token',
            TRUSTED_AGENT_CARD_URLS: [
              'https://127.0.0.1:5262/card',
              'http://127.0.0.1:5263/.well-known/agent-card.json',
              'http://127.0.0.1:5261/card',
              ...names.map(cardUrl),
              previewUrl,
              authCard,
              protectedCard,
              mediaCard,
              legacyCard,
              'http://127.0.0.1:5214/.well-known/agent-card.json',
              'http://127.0.0.1:5215/.well-known/agent-card.json',
              'http://127.0.0.1:5216/card',
              'http://127.0.0.1:5217/.well-known/agent-card.json',
              'http://127.0.0.1:5218/.well-known/agent-card.json',
              'http://127.0.0.1:5222/card',
              'http://127.0.0.1:5230/.well-known/agent-card.json',
              'http://127.0.0.1:5231/.well-known/agent-card.json',
              'http://127.0.0.1:5232/.well-known/agent-card.json',
              'http://127.0.0.1:5242/.well-known/agent-card.json',
              'http://127.0.0.1:5248/.well-known/agent-card.json',
              'http://127.0.0.1:5249/.well-known/agent-card.json',
              'http://127.0.0.1:5196/card',
              'http://127.0.0.1:5199/card',
              'http://127.0.0.1:5212/.well-known/agent-card.json',
              'http://127.0.0.1:5213/.well-known/agent-card.json',
              ...['reader', 'search', 'stats', 'review'].map(
                (name) => 'http://127.0.0.1:5201/' + name,
              ),
            ].join(','),
            TRUSTED_AGENT_RPC_URLS: [
              'https://127.0.0.1:5262/rpc',
              'http://127.0.0.1:5263/rpc',
              'http://127.0.0.1:5261/extended',
              'http://127.0.0.1:5261/rpc',
              ...names.map((role) => origin(role) + '/rpc'),
              authRpc,
              authRpc + '/new',
              extendedRpc,
              businessRpc,
              mediaRpc,
              legacyRpc,
              'http://127.0.0.1:5214/rpc',
              'http://127.0.0.1:5215/rpc',
              'http://127.0.0.1:5216/rpc',
              'http://127.0.0.1:5217/rpc',
              'http://127.0.0.1:5218/rpc',
              'http://127.0.0.1:5222/rpc',
              'http://127.0.0.1:5223/',
              'http://127.0.0.1:5230/rpc',
              'http://127.0.0.1:5231/rpc',
              'http://127.0.0.1:5232/rpc',
              'http://127.0.0.1:5242/rpc',
              'http://127.0.0.1:5248/rpc',
              'http://127.0.0.1:5249/rpc',
              'http://127.0.0.1:5196/rpc',
              'http://127.0.0.1:5199/rest',
              'http://127.0.0.1:5200/',
              'http://127.0.0.1:5201/rpc',
              'http://127.0.0.1:5212/rpc',
              'http://127.0.0.1:5213/rpc',
            ].join(','),
          },
          timeout: 120000,
        },
        {
          command:
            'pnpm --filter @shunhua/docs --filter @shunhua/web build && pnpm --filter @shunhua/web exec vite preview --port 5191',
          url: 'http://127.0.0.1:5191/api/health',
          env: { API_ORIGIN: 'http://127.0.0.1:3191', BETTER_AUTH_URL: 'http://127.0.0.1:5191' },
          timeout: 180000,
        },
      ],
  use: { baseURL: process.env.WEB_URL || 'http://127.0.0.1:5191', locale: 'zh-CN' },
})
