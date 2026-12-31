import { Controller, Get, Header, Inject, ServiceUnavailableException } from '@nestjs/common'
import type { Health } from '@shunhua/contracts'
import { Database } from './database.js'

@Controller('health')
export class HealthController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async check(): Promise<Health> {
    try {
      await this.db.$queryRaw`SELECT 1`
      return { database: 'connected' }
    } catch {
      throw new ServiceUnavailableException({ database: 'unavailable' } satisfies Health)
    }
  }
}
