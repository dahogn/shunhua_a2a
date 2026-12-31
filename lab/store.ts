import { DatabaseSync } from 'node:sqlite'
import { Task, TaskState, type ListTasksRequest } from '@a2a-js/sdk'
import { InMemoryTaskStore, type ServerCallContext, type TaskStore } from '@a2a-js/sdk/server'
import { budget } from './budget.ts'

// 每个卷只有一个上游服务身份。空间、调用者与目标的归属由网关校验。
export class Journal implements TaskStore {
  private db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec('CREATE TABLE IF NOT EXISTS usage(day TEXT PRIMARY KEY,calls INTEGER)')
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, context TEXT, updated INTEGER, body TEXT); CREATE INDEX IF NOT EXISTS recent ON tasks(context,updated)',
    )
    for (const row of this.db
      .prepare(
        "SELECT body FROM tasks WHERE json_extract(body,'$.status.state')='TASK_STATE_WORKING'",
      )
      .all()) {
      const task = Task.fromJSON(JSON.parse(String(row.body)))
      task.status = {
        state: TaskState.TASK_STATE_FAILED,
        timestamp: new Date().toISOString(),
        message: undefined,
      }
      this.write(task)
    }
  }
  reserve() {
    const day = new Date().toISOString().slice(0, 10)
    const result = this.db
      .prepare(
        'INSERT INTO usage VALUES (?,1) ON CONFLICT(day) DO UPDATE SET calls=calls+1 WHERE calls<?',
      )
      .run(day, budget.daily)
    if (!result.changes) throw new Error('今日预算已用完')
  }
  private write(task: Task) {
    this.db
      .prepare('INSERT OR REPLACE INTO tasks VALUES (?,?,?,?)')
      .run(task.id, task.contextId, Date.now(), JSON.stringify(Task.toJSON(task)))
    this.db.prepare('DELETE FROM tasks WHERE updated < ?').run(Date.now() - 30 * 86400000)
  }
  async save(task: Task) {
    this.write(task)
  }
  async load(id: string) {
    const row = this.db.prepare('SELECT body FROM tasks WHERE id=?').get(id)
    return row ? Task.fromJSON(JSON.parse(String(row.body))) : undefined
  }
  async list(params: ListTasksRequest, ctx: ServerCallContext) {
    const index = new InMemoryTaskStore()
    for (const row of this.db.prepare('SELECT body FROM tasks').iterate())
      await index.save(Task.fromJSON(JSON.parse(String(row.body))), ctx)
    return index.list(params, ctx)
  }
  recent(context: string) {
    return this.db
      .prepare('SELECT body FROM tasks WHERE context=? ORDER BY updated DESC LIMIT 4')
      .all(context)
      .reverse()
      .map((row) => Task.fromJSON(JSON.parse(String(row.body))))
  }
}
