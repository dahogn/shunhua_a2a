import { defineConfig } from '@playwright/test'
import base from './playwright.config.ts'

if (!Array.isArray(base.webServer)) throw new Error('Connector 测试需要本地隔离 Server')
export default defineConfig({
  ...base,
  workers: 1,
  testDir: './tests/connector',
  outputDir: 'output/connector',
})
