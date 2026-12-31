import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { Task, TaskState } from '@a2a-js/sdk'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collaborators, trace } from './collaboration.ts'
import { run } from './agent.ts'
import { budget } from './budget.ts'
import { stats, cited, literature } from './research.ts'
import { Journal } from './store.ts'

test('跨多跳和往返委托共享同一截止时间，阻止相同任务循环', () => {
  const root = randomUUID()
  const first = trace(root, '核查 数据')
  const next = trace(randomUUID(), '查阅文献', first)
  const third = trace(randomUUID(), '提取摘要', next)
  const fourth = trace(root, '复核补充材料', third)
  assert.equal(fourth.deadline, first.deadline)
  assert.equal(fourth.path.length, 4)
  assert.throws(() => trace(root, '  核查  数据 ', fourth), /重复委托/)
  assert.equal(trace(root, '任务', { ...third, deadline: 1 }).deadline, 1)
})

test('按当前身份查询目录，仅委托本集群成员，拒绝本身和无变化的重复委托', async (t) => {
  const parent = randomUUID()
  const target = randomUUID()
  const outside = randomUUID()
  const self = {
    id: randomUUID(),
    space: randomUUID(),
    key: randomUUID(),
    token: randomUUID(),
    peers: [parent, target],
  }
  const base = 'http://api:3000/spaces/' + self.space + '/agents'
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push(url)
    assert(new Headers(init.headers).get('Authorization') === 'Bearer ' + self.key)
    if (url !== base) return new Response(null, { status: 503 })
    return Response.json(
      [parent, target, outside].map((id) => ({
        id,
        name: '助手',
        description: '检索',
        gatewayCardUrl: base + '/' + id + '/.well-known/agent-card.json',
      })),
    )
  })
  const team = collaborators(
    self,
    trace(self.id, '复核', trace(parent, '分析数据')),
    new AbortController().signal,
    new Map(),
    () => {},
    { messageId: randomUUID() },
  )
  assert.deepEqual(
    (await team.discover()).map((entry) => entry.id),
    [parent, target],
  )
  await team.consult(outside, '其他空间服务')
  await team.consult(parent, '分析数据')
  await team.consult(self.id, '分析数据')
  await team.consult(randomUUID(), '未知目标')
  assert.deepEqual(requests, [base])
  const results = await Promise.allSettled([
    team.consult(target, '查找材料'),
    team.consult(target, '查找材料'),
  ])
  assert.equal(results.filter((r) => r.status === 'rejected').length, 1)
  assert.equal(requests[1], base + '/' + target + '/.well-known/agent-card.json')
})

test('配对统计、常量和直方图频数', () => {
  const s = stats([1, 2, 3], [5, 4, 3])
  assert.equal(s.mean, 2)
  assert.equal(s.y?.mean, 4)
  assert.equal(s.sampleSD, 1)
  assert.equal(s.pearson, -1)
  assert.deepEqual(s.difference, { mean: 2, sampleSD: 2, positive: 2, negative: 0, zero: 1 })
  assert.equal(stats([1, 2]).difference, undefined)
  assert.deepEqual(s.centered, { xx: 2, yy: 2, xy: -2 })
  assert.deepEqual(
    s.chart.split('\n').map((row) => Number(row.split(' ').at(-1))),
    [1, 2],
  )
  assert.equal(stats([2, 2], [3, 4]).pearson, undefined)
})

function modelStream(delta: object, finish_reason = 'stop') {
  const part = { choices: [{ index: 0, delta, finish_reason }] }
  return new Response('data: ' + JSON.stringify(part) + '\n\ndata: [DONE]\n\n', {
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

test('深层任务完整使用工具，多次检索目录和计算，模型看不到调用凭证或关联头', async (t) => {
  const self = {
    id: randomUUID(),
    space: randomUUID(),
    key: randomUUID(),
    token: randomUUID(),
    peers: [],
  }
  const origin = { messageId: randomUUID(), link: randomUUID() }
  const data = [1, 2, 3, 4, 5]
  const prompt = '依次计算四个相邻数对的均值 ' + data.join('、')
  const upstream = trace(randomUUID(), '写作', trace(randomUUID(), '核对'))
  const route = trace(self.id, prompt, upstream)
  let steps = 0,
    lookups = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (String(url) === 'http://api:3000/spaces/' + self.space + '/agents') {
      lookups++
      return Response.json([])
    }
    assert.equal(new URL(url).hostname, 'api.deepseek.com')
    const body = String(init.body)
    for (const secret of [self.key, self.token, origin.link])
      assert.equal(body.includes(secret), false)
    const input = JSON.parse(body)
    assert.ok(
      input.tools.some((item: { function: { name: string } }) => item.function.name === 'consult'),
    )
    const done = steps === 8
    const action = steps <= 3 ? 'catalog' : 'statistics'
    const args =
      steps <= 3 ? {} : { x: data.slice(steps - 4, steps - 2), y: steps === 4 ? [3, 4] : undefined }
    assert.equal(input.stream, true)
    if (done) {
      // 模型收到和用户相同的分组结果，解释统计量时无需自行重算频数。
      assert.ok(body.includes('████'))
      return modelStream({
        role: 'assistant',
        content: '完成\n' + stats([1, 2]).chart.replaceAll(' ', '  '),
      })
    }
    return modelStream(
      {
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: randomUUID(),
            type: 'function',
            function: { name: action, arguments: JSON.stringify(args) },
          },
        ],
      },
      'tool_calls',
    )
  })
  const result = await run(
    'data',
    self,
    route,
    prompt,
    new AbortController().signal,
    () => {},
    () => steps++,
    origin,
    { model: 'deepseek-flash', apiKey: randomUUID() },
  )
  assert.equal(lookups, 4)
  assert.equal(steps, 8)
  assert.equal(result.output?.split('频数分布').length, 4)
  assert.equal(result.output?.replace(/ +/g, ' ').split(stats([1, 2]).chart).length, 2)
  assert.ok(result.output?.includes('配对差值（y−x）均值 2，样本标准差 0'))
})

test('检索复用编号、保留候选摘要和来源，区分无结果与服务失败', async (t) => {
  const doi = '10.1000/test'
  const abstract = '前言' + '正文'.repeat(550) + '结论'
  let requests = 0
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    requests++
    if (url.hostname === 'api.crossref.org') {
      const item = { DOI: doi, title: ['测试题录'], abstract, 'container-title': ['测试期刊'] }
      return Response.json({ message: { items: [item, item] } })
    }
    if (url.searchParams.get('query')?.includes('empty')) return Response.json({ hitCount: 0 })
    return new Response(null, { status: 503 })
  })
  const refs = new Map()
  const { candidates, find } = literature(
    Date.now() + 60000,
    new AbortController().signal,
    refs,
    () => {},
  )
  const input = { database: 'Crossref', query: 'paper title', from: 2023 } as const
  const rows = await find(input)
  assert.ok(typeof rows !== 'string')
  assert.equal(rows.results.length, 1)
  assert.match(rows.results[0].abstract, /^前言.*摘要中段省略.*结论$/)
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].abstract, abstract)
  assert.equal(refs.get(doi).venue, '测试期刊')
  assert.match(String(await find({ ...input, query: 'Title   Paper' })), /相同检索/)
  const other = { ...input, database: 'EuropePMC' } as const
  assert.match(String(await find({ ...other, query: 'empty' })), /未找到/)
  assert.match(String(await find(other)), /暂不可用/)
  assert.match(String(await find({ ...other, query: 'different' })), /暂不可用/)
  assert.equal(requests, 3)
})

test('单篇 DOI 接口遇到临时故障，用精确题录过滤复核，排除其他文章', async (t) => {
  const doi = '10.1000/abc'
  const requests: URL[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    requests.push(url)
    if (requests.length === 1) return new Response(null, { status: 503 })
    const paper = { DOI: doi, title: ['测试题录'], abstract: '测试摘要' }
    return Response.json({ message: { items: [{ ...paper, DOI: '10.1000/other' }, paper] } })
  })
  const { find, candidates } = literature(
    Date.now() + 30000,
    new AbortController().signal,
    new Map(),
    () => {},
  )
  await find({ query: doi, database: 'Crossref', from: 2023 })
  assert.equal(requests[0].pathname, '/works/' + encodeURIComponent(doi))
  assert.equal(requests[1].searchParams.get('filter'), 'doi:' + doi)
  assert.deepEqual(
    candidates.map((p) => p.doi),
    [doi],
  )
})

test('新引文必须有来源，用户提供的标识不计作工具验证', () => {
  const doi = '10.1145/3639474.3640076'
  const ref = {
    doi,
    title: 'Does ChatGPT Help With Introductory Programming?',
    year: '2024',
    authors: 'Xue et al.',
  }
  assert.deepEqual(cited('https://doi.org/' + doi + '.', '', new Map([[doi, ref]])), [ref])
  assert.deepEqual(cited(doi, doi, new Map()), [])
  assert.throws(() => cited(doi, '', new Map()))
})

test('收尾时要求交付正文，拒绝把模型写出的调用标记发布成报告', async (t) => {
  const id = randomUUID()
  const self = { id, space: randomUUID(), key: randomUUID(), token: randomUUID(), peers: [] }
  const route = { ...trace(id, '整理证据'), deadline: Date.now() + 15000 }
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (String(url).startsWith('http://api:3000/')) return Response.json([])
    const { tools, messages } = JSON.parse(String(init.body))
    assert.ok(!tools?.length)
    assert.match(messages.at(-1).content, /交付最终正文/)
    return modelStream({ role: 'assistant', content: '我将核算。\n<｜｜DSML｜｜ calls>' })
  })
  await assert.rejects(
    run(
      'report',
      self,
      route,
      '整理证据',
      new AbortController().signal,
      () => {},
      () => {},
      { messageId: randomUUID() },
      { model: 'deepseek-flash', apiKey: randomUUID() },
    ),
    /工具请求未执行/,
  )
})

test('重启保留任务和模型预算，中断的推理标为失败', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'research-')), 'tasks.sqlite')
  const db = new Journal(path)
  for (const state of ['WORKING', 'COMPLETED'])
    await db.save(
      Task.fromJSON({ id: state, contextId: 'ctx', status: { state: 'TASK_STATE_' + state } }),
    )
  for (let i = 0; i < budget.daily; i++) db.reserve()
  const next = new Journal(path)
  assert.throws(() => next.reserve())
  assert.equal((await next.load('WORKING'))?.status?.state, TaskState.TASK_STATE_FAILED)
  assert.equal((await next.load('COMPLETED'))?.status?.state, TaskState.TASK_STATE_COMPLETED)
})
