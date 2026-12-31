import { channel } from 'node:diagnostics_channel'
import process from 'node:process'
import { setInterval } from 'node:timers'

// 仅由性能测试子进程载入，利用现有健康请求划分测量窗口。
let peak = 0
const sample = () => (peak = Math.max(peak, process.memoryUsage.rss()))
setInterval(sample, 25).unref()

channel('http.server.request.start').subscribe(({ request, response }) => {
  if (request.url !== '/api/health?sample') return
  const { user, system } = process.cpuUsage()
  response.setHeader(
    'X-Test-Usage',
    JSON.stringify({
      cpuUs: user + system,
      rss: process.memoryUsage.rss(),
      peak: sample(),
    }),
  )
  peak = 0
})
