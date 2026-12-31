import { z } from 'zod'

// 网关单次调用最长 5 分钟。所有后续委托共享入口的绝对截止时间。
const positive = z.coerce.number().int().positive()
export const budget = {
  timeout: positive.max(290000).default(240000).parse(process.env.LAB_TIMEOUT_MS),
  concurrent: positive.default(3).parse(process.env.LAB_MAX_CONCURRENT_TASKS),
  requests: positive.default(24).parse(process.env.LAB_MAX_MODEL_REQUESTS),
  daily: positive.default(100).parse(process.env.LAB_DAILY_MODEL_REQUESTS),
}
