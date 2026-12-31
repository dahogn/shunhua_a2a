import type { Page } from '@playwright/test'
import { setTimeout } from 'node:timers/promises'

// 并发用例共享 IP，下一轮注册名额也可能被其他用例先用完。
export async function signupWithRetry<
  T extends { status(): number; headers(): Record<string, string> },
>(send: () => Promise<T>) {
  for (let i = 0; i < 2; i++) {
    const response = await send()
    if (response.status() !== 429) return response
    await setTimeout(Number(response.headers()['x-retry-after'] ?? 10) * 1000 + 500)
  }
  return send()
}

export function register(page: Page, data: Record<string, string>) {
  return signupWithRetry(() =>
    page.request.post('/api/auth/sign-up/email', { headers: { 'X-Shunhua': 'web' }, data }),
  )
}
