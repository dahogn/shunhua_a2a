import { expect, it, vi } from 'vitest'
import { HealthController } from '../src/health.controller.js'
import { Database } from '../src/database.js'

it('数据库不可达时返回 503，隐藏内部错误', async () => {
  const db = new Database()
  vi.spyOn(db, '$queryRaw').mockRejectedValue(new Error('private database details'))
  await expect(new HealthController(db).check()).rejects.toMatchObject({
    status: 503,
    response: { database: 'unavailable' },
  })
  await db.$disconnect()
})
