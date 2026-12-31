import { Message, SendMessageRequest, TaskState } from '@a2a-js/sdk'
import { protocolAgent } from '../e2e/protocol-agent.ts'
import { sdkClient } from '../e2e/sdk-client.ts'

// 独立进程只拿到回环代理的地址和本机凭证。固定测试服务仅接受无费用的样例委托。
const target = process.env.LOCAL_TARGET!
const token = process.env.SHUNHUA_PROXY_TOKEN!
if (!target.startsWith('http://127.0.0.1:5240/') || !token.startsWith('shp_'))
  throw new Error('本机配置错误')

await protocolAgent(5238, undefined, {
  anonymous: true,
  name: '本机校对',
  streamText: '生成样例产物',
  followUp: true,
  async reply(message, headers) {
    if (message.messageId !== 'delegate') return message.parts
    const link = headers['x-shunhua-invocation-link']
    const traceparent = headers.traceparent
    if (typeof link !== 'string' || typeof traceparent !== 'string')
      throw new Error('缺少请求上下文')
    const client = await sdkClient(target, token)
    const request = SendMessageRequest.fromJSON({
      message: { role: 'ROLE_USER', messageId: 'stream', parts: [{ text: '核对样例' }] },
    })
    let text = ''
    let finished = false
    for await (const { payload } of client.sendMessageStream(request, {
      serviceParameters: { traceparent, 'X-Shunhua-Parent-Link': link },
    })) {
      if (payload?.$case === 'artifactUpdate')
        for (const { content } of payload.value.artifact?.parts ?? [])
          if (content?.$case === 'text') text += content.value
      if (payload?.$case === 'statusUpdate')
        finished = payload.value.status?.state === TaskState.TASK_STATE_COMPLETED
    }
    if (!finished) throw new Error('下游未完成')
    return Message.fromJSON({ parts: [{ text: '已核对 ' + text }] }).parts
  },
})
