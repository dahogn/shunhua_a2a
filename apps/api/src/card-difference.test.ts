import { expect, it } from 'vitest'
import { compareCards, fingerprint, type CardState } from './card-difference.js'

function service(): CardState {
  return {
    cardUrl: 'https://private.example/card',
    card: {
      name: '文献助手',
      version: '1.0.0',
      description: '题录查询',
      defaultInputModes: ['text/plain'],
      defaultOutputModes: ['text/plain'],
      capabilities: { streaming: true },
      supportedInterfaces: [
        { url: 'https://private.example/rpc', protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
      ],
      skills: ['查找', '摘要'].map((name) => ({
        name,
        id: name,
        description: name,
        tags: ['a', 'b'],
      })),
    },
  }
}

it('卡片键、技能和标签重新排列不产生变更，描述调整保留技能归属', () => {
  const a = service(),
    b = service()
  b.card.skills.reverse()
  b.card.skills[0].tags.reverse()
  expect(fingerprint(b)).toBe(fingerprint(a))
  expect(compareCards(a, b).differences).toEqual([])
  b.card.skills[0].description = '提取摘要'
  expect(compareCards(a, b)).toMatchObject({
    risky: false,
    differences: [{ field: 'description', skill: '摘要' }],
  })
})

it('同版本下检查流、技能输入格式、端点及认证，避免保留私有字段和受限技能名', () => {
  const a = service(),
    b = service()
  b.card.capabilities.streaming = false
  b.card.supportedInterfaces[0].url += '/new'
  b.card.skills[0].inputModes = ['application/json']
  b.card.securitySchemes = {
    confidential: { apiKeySecurityScheme: { name: 'private_header', in: 'header' } },
  }
  b.restrictedSkills = ['摘要']
  const delta = compareCards(a, b)
  expect(delta.risky).toBe(true)
  expect(delta.differences.map((d) => d.field)).toEqual(
    expect.arrayContaining(['auth', 'endpoint', 'streaming', 'input']),
  )
  expect(JSON.stringify(delta)).not.toMatch(/private|摘要|confidential/)
  expect(fingerprint(a)).not.toBe(fingerprint(b))
})
