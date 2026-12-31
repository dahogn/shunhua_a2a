import {
  badResponse,
  inspectResult,
  invalid,
  missing,
  page,
  privateGatewayValue,
  type Call,
} from '@shunhua/a2a'
import type { Database } from './database.js'

type Scope = { spaceId: string; caller: string; targetId: string }
function validId(id: string) {
  return (
    id.length > 0 &&
    Buffer.byteLength(id) <= 1024 &&
    !id.includes('\0') &&
    id.isWellFormed() &&
    !privateGatewayValue.test(id)
  )
}

export class Tasks {
  private taskId?: string
  private contextId?: string
  get binding() {
    return { taskId: this.taskId || null, contextId: this.contextId || null }
  }
  constructor(
    private db: Database,
    private scope: Scope,
  ) {}

  async authorize(call: Call) {
    const { contextId, taskId, references = [] } = call
    const ids = new Set(references)
    if (taskId) ids.add(taskId)
    if (![...ids].every(validId) || (contextId && !validId(contextId))) throw invalid()
    if (ids.size) {
      const tasks = await this.db.gatewayBinding.findMany({
        where: { ...this.scope, kind: 'task', remoteId: { in: [...ids] } },
      })
      if (tasks.length !== ids.size) throw missing()
      this.taskId = taskId
      this.contextId = tasks.find((t) => t.remoteId === taskId)?.contextId
      if (contextId && this.contextId && this.contextId !== contextId) throw invalid()
    }
    if (contextId && !this.contextId) {
      if (
        !(await this.db.gatewayBinding.findFirst({
          where: { ...this.scope, kind: 'context', remoteId: contextId },
        }))
      )
        throw missing()
      this.contextId = contextId
    }
  }

  async observe(method: string, result: unknown, first = true) {
    const event = inspectResult(method, result, first)
    // 独立消息可以引用任务，但只有任务快照才能建立任务归属并触发后台续接。
    if (event.kind === 'message' && this.taskId && event.taskId && event.taskId !== this.taskId)
      throw badResponse()
    if (event.kind === 'message') event.taskId = ''
    const { contextId, taskId } = event
    if (!taskId && !contextId) return event
    if (
      !validId(contextId) ||
      (taskId && !validId(taskId)) ||
      (this.contextId && contextId !== this.contextId) ||
      (this.taskId && taskId && taskId !== this.taskId)
    )
      throw badResponse()
    const add: (Scope & { kind: string; remoteId: string; contextId: string })[] = []
    if (!this.contextId)
      add.push({ ...this.scope, kind: 'context', remoteId: contextId, contextId })
    if (taskId && !this.taskId)
      add.push({ ...this.scope, kind: 'task', remoteId: taskId, contextId })
    if (add.length) {
      // 唯一约束处理并发首帧。先确认全部绑定，再将任何内容交给客户端。
      await this.db.$transaction(async (tx) => {
        await tx.gatewayBinding.createMany({ data: add, skipDuplicates: true })
        if ((await tx.gatewayBinding.count({ where: { OR: add } })) !== add.length)
          throw badResponse()
      })
      this.contextId = contextId
      this.taskId = taskId
    }
    return event
  }

  async list(
    list: { size: number; offset: number },
    read: (pageToken: string) => Promise<unknown>,
  ) {
    // 上游各身份共用服务账号。只对当前身份的任务计数、分页，不暴露上游游标。
    const where = { ...this.scope, kind: 'task', contextId: this.contextId }
    const tasks = []
    const matched = new Set<string>()
    let bindingCount: number | undefined
    const seen = new Set<string>()
    let token = ''
    do {
      if (seen.size >= 100) throw badResponse()
      seen.add(token)
      const data = page.parse(await read(token))
      token = data.nextPageToken
      if (data.tasks.length > 100 || (token && seen.has(token))) throw badResponse()
      const rows = await this.db.gatewayBinding.findMany({
        where: { ...where, remoteId: { in: data.tasks.map((t) => t.id) } },
        select: { remoteId: true, contextId: true },
      })
      const owned = new Map(rows.map((r) => [r.remoteId, r.contextId]))
      for (const task of data.tasks) {
        if (matched.has(task.id) || owned.get(task.id) !== task.contextId) continue
        if (matched.size >= list.offset && tasks.length < list.size) tasks.push(task)
        matched.add(task.id)
      }
      // 绑定数仅是上限，状态过滤或上游清理会减少实际结果。达到上限时复核并发新增的绑定。
      if (token && (bindingCount === undefined || matched.size >= bindingCount)) {
        bindingCount = await this.db.gatewayBinding.count({ where })
        if (matched.size === bindingCount) break
      }
    } while (token)
    const totalSize = matched.size
    const end = list.offset + list.size
    return {
      tasks,
      totalSize,
      pageSize: list.size,
      nextPageToken: end < totalSize ? String(end) : '',
    }
  }
}
