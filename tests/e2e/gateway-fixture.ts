import { randomUUID } from 'node:crypto'
import { parseSseStream } from '@a2a-js/sdk'
import { expect, type APIRequestContext } from '@playwright/test'
import { signupWithRetry } from './signup.js'

export async function canvas(viewer: APIRequestContext, url: string) {
  const { cookies } = await viewer.storageState()
  const cookie = cookies.map((c) => c.name + '=' + c.value).join('; ')
  const response = await fetch(url, {
    headers: { cookie },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  expect(response.status).toBe(200)
  return parseSseStream(response)
}

export async function gatewaySpace(request: APIRequestContext, name: string) {
  const headers = { 'X-Shunhua': 'web' }
  const data = { name, email: randomUUID() + '@example.test', password: randomUUID() }
  const signup = await signupWithRetry(() =>
    request.post('/api/auth/sign-up/email', { headers, data }),
  )
  expect(signup.ok()).toBe(true)
  const post = async (url: string, data: object = {}) => {
    const res = await request.post(url, { headers, data })
    expect(res.ok(), url + ' ' + res.status()).toBe(true)
    return res.json().catch(() => null)
  }
  const { id: space } = await post('/api/spaces', { name })
  const base = '/api/spaces/' + space
  return {
    base,
    space,
    login: { email: data.email, password: data.password },
    post,
    async issue(path = base + '/me/key'): Promise<string> {
      await post(path)
      return (await post(path + '/reveal')).key
    },
    async dispose() {
      expect((await request.delete(base, { headers, data: { name } })).ok()).toBe(true)
    },
  }
}

export { sdkClient } from './sdk-client.js'
