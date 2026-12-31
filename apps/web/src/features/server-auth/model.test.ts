import type { AgentPreview, UpstreamFactor } from '@shunhua/contracts'
import { expect, test } from 'vitest'
import { suggestedChoices, upstream } from './model'

const cardUrl = 'https://service.example/card'
const url = 'https://service.example/rpc'
const extendedUrl = 'https://service.example/extended'
const tokenUrl = 'https://identity.example/token'
const apiKey = { type: 'apiKey', location: 'header', name: 'X-Tenant', value: 'example' } as const
const bearer = { type: 'bearer', token: 'sample' } as const
const business = { id: 'apiKey', factors: [apiKey] }

test('只展示完整支持的备选组合，预填所选组合的必要授权范围', () => {
  const preview = {
    card: {
      securityRequirements: [
        { schemes: { session: {}, unavailable: {} } },
        { schemes: { session: {}, account: { list: ['read'] } } },
        { schemes: {} },
      ],
    },
    selectedIndex: 0,
    interfaces: [{ protocolVersion: '1.0' }],
    schemes: {
      session: { type: 'apiKey', location: 'header', name: 'X-Tenant' },
      account: { type: 'oauth2', clientCredentials: true, tokenUrl, scopes: ['read', 'write'] },
    },
  } as unknown as AgentPreview
  expect(suggestedChoices(preview)).toEqual([
    {
      id: 'scheme-1',
      factors: [
        { ...apiKey, value: '' },
        { type: 'oauth2', tokenUrl, clientId: '', clientSecret: '', scopes: ['read'] },
      ],
    },
  ])
  expect(suggestedChoices({ ...preview, supportedOptions: [] })).toEqual([])
})

test('0.3 接口优先使用 security 中的顺序和 API Key 位置', () => {
  const preview = {
    card: {
      security: [{ key: [] }],
      securityRequirements: [{ schemes: { account: {} } }],
    },
    selectedIndex: 0,
    interfaces: [{ protocolVersion: '0.3.0' }],
    schemes: { key: { type: 'apiKey', in: 'cookie', name: 'session' } },
  } as unknown as AgentPreview
  expect(suggestedChoices(preview)).toEqual([
    {
      id: 'scheme-0',
      factors: [{ type: 'apiKey', location: 'cookie', name: 'session', value: '' }],
    },
  ])
})

test('预览时只发送初始卡片所需凭证，显式核准后再附上业务与扩展凭证', () => {
  const extension: UpstreamFactor[] = [{ type: 'basic', username: 'user', password: 'sample' }]
  const draft = { business, card: [bearer], extension }
  expect(upstream({ business }, cardUrl)).toEqual({ mode: 'anonymous' })
  expect(upstream(draft, cardUrl)).toEqual({
    mode: 'configured',
    cardUrl,
    cardFactors: [bearer],
    factors: [],
  })
  expect(upstream(draft, cardUrl, url, extendedUrl)).toEqual({
    mode: 'configured',
    url,
    factors: [apiKey],
    cardUrl,
    cardFactors: [bearer],
    extendedUrl,
    extendedFactors: extension,
  })
})

test('分别保留已有配置、只授权业务或显式复用业务凭证', () => {
  expect(upstream({ business: { id: 'keep', factors: [] } }, cardUrl, url)).toBeUndefined()
  expect(upstream({ business }, cardUrl, url)).toEqual({
    mode: 'configured',
    factors: [apiKey],
    url,
  })
  expect(upstream({ business, card: 'reuse' }, cardUrl, url)).toEqual({
    mode: 'configured',
    factors: [apiKey],
    cardUrl,
    url,
  })
})
