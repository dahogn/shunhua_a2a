import { expect, it } from 'vitest'
import { cardAddress, decodeReply, inputSchema } from '@shunhua/a2a'
import { agentSource } from '@shunhua/contracts'
import { frame, maskPayload } from './observation.js'

it('保留协议说明、结构化字段和文件内容，历史回放与实时回复一致', () => {
  const parts = [
    { text: '查询结果\n\n调用示例：Authorization: Bearer <API_KEY>' },
    {
      data: {
        sessionId: '示例',
        token: '词元',
        headers: [{ name: 'Authorization', value: '说明' }],
      },
    },
    { raw: Buffer.from('password=example').toString('base64') },
  ]
  const reply = { id: 1, result: { message: { parts } } }
  expect(frame(2, reply)).toMatchObject({ direction: 'response', payload: reply })
})

it('仅将数据库无法保存的字符替换为 Unicode 替代字符', () => {
  const body = { '键\0': ['正文\0', '\ud800', '📄'] }
  expect(frame(1, body).payload).toEqual({ '键�': ['正文�', '�', '📄'] })
})

it('任务快照标明同帧消息、状态、产物和文件，保持分页游标和普通 ID', () => {
  const payload = {
    result: {
      tasks: [
        {
          id: 'task-12345678901234567',
          status: { state: 'TASK_STATE_COMPLETED' },
          history: [{ parts: [{ text: '输入' }] }],
          artifacts: [{ parts: [{ raw: 'aGk=' }] }],
        },
      ],
      nextPageToken: '10',
    },
  }
  const recorded = frame(2, payload)
  expect(recorded.payload).toEqual(payload)
  expect(recorded.kinds).toEqual(['status', 'message', 'artifact', 'file'])
  expect(
    frame(3, {
      result: { artifactUpdate: { append: true, artifact: { parts: [{ text: '更新' }] } } },
    }).kinds,
  ).toEqual(['artifact'])
})

it('观测读取时隐藏嵌套凭证、认证头和文本令牌，保留原事件', () => {
  const payload = {
    metadata: { access_token: 'sensitive', headers: [{ name: 'X-API-Key', value: 'sensitive' }] },
    parts: [
      { text: '说明 Bearer sensitive，测试' },
      {
        data: {
          url: 'https://example.test?token=sensitive&item=1',
          password: 'sensitive',
          count: 4,
        },
      },
    ],
  }
  const safe = JSON.stringify(maskPayload(payload))
  expect(safe).not.toContain('sensitive')
  expect(safe).toContain('item=1')
  expect(safe).toContain('"count":4')
  expect(payload.metadata.access_token).toBe('sensitive')
})

it('Connector 本机凭证、绑定凭证和隧道票据只允许在各自的授权通道出现', () => {
  for (const prefix of ['shp_', 'shc_', 'sht_']) {
    const token = prefix + 'a'.repeat(43)
    expect(maskPayload({ text: token })).toEqual({ text: '[已隐藏]' })
    expect(() => cardAddress('https://example.org/' + token)).toThrow()
    expect(
      inputSchema({ type: 'object', properties: { id: { type: 'string', description: token } } }),
    ).toBeUndefined()
    expect(
      agentSource.safeParse({
        cardUrl: 'https://example.org/card',
        upstream: { mode: 'bearer', url: 'https://example.org/rpc', token },
      }).success,
    ).toBe(false)
    const reply = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      result: { message: { parts: [{ text: token }] } },
    })
    expect(() => decodeReply(reply, 1)).toThrow()
  }
})
