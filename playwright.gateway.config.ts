import { defineConfig } from '@playwright/test'
import base from './playwright.config.ts'

// 协议回归直接访问隔离的测试 Server，不启动文档和 Console。
if (!Array.isArray(base.webServer)) throw new Error('协议回归需本地测试环境，请清除 WEB_URL')
const [api] = base.webServer
const baseURL = new URL(api.url!).origin
export default defineConfig({
  ...base,
  testMatch: [
    'protocol*.spec.ts',
    'bindings.spec.ts',
    'access.spec.ts',
    'traffic.spec.ts',
    'trace.spec.ts',
    'circuit.spec.ts',
    'delegation.spec.ts',
    'credential-expiry.spec.ts',
    'retention.spec.ts',
    'gateway-interruption.spec.ts',
  ],
  webServer: { ...api, env: { ...api.env, BETTER_AUTH_URL: baseURL } },
  use: { ...base.use, baseURL },
})
