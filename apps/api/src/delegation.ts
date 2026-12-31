import { codes } from '@shunhua/a2a'
import type { Database } from './database.js'
import { GatewayError } from './diagnostics.js'
import { openKey, sealKey } from './key-storage.js'
import { chainLimits } from './traffic.js'

// 同一服务可能并行处理多项委托。每次只给实际接收者签发本次调用的关联标记。
// 关联仅用于观测与限制委托，调用仍按 Agent 自身权限处理。
const scope = (spaceId: string, targetId: string) => JSON.stringify([spaceId, targetId])

export function invocationLink(spaceId: string, targetId: string, id: string) {
  return 'shl_' + sealKey('invocation', scope(spaceId, targetId), id)
}

export async function delegation(
  db: Database,
  { spaceId, caller, targetId: next }: { spaceId: string; caller: string; targetId: string },
  link: string | undefined,
  method: string,
) {
  if (!caller.startsWith('agent:') || !link || !/^shl_[A-Za-z0-9+/]{40,128}={0,2}$/.test(link))
    return
  const targetId = caller.slice(6)
  let id: string
  try {
    id = openKey('invocation', scope(spaceId, targetId), link.slice(4))
  } catch {
    return
  }
  // 发起取消和原流收尾可能并行。普通委托只关联执行中的父调用。
  // 从直接父调用沿已核验的边向上走。检查首跳的 Agent 调用方，允许兄弟分支使用同一服务。
  const [path] = await db.$queryRaw<{ root: string; depth: number; cycle: boolean }[]>`
    WITH RECURSIVE branch AS (
      SELECT COALESCE("rootInvocationId", id) AS root, "parentInvocationId", "targetId", caller, 1 AS depth
      FROM "Invocation"
      WHERE id=${id} AND "spaceId"=${spaceId} AND "targetId"=${targetId}
        AND "deadlineAt" > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
        AND (status='RUNNING' OR ${method === 'CancelTask'})
      UNION ALL
      SELECT b.root, i."parentInvocationId", i."targetId", i.caller, b.depth+1
      FROM branch b JOIN "Invocation" i ON i.id=b."parentInvocationId"
      WHERE i."spaceId"=${spaceId} AND b.depth < ${chainLimits.depth}
    )
    SELECT root, max(depth) AS depth,
      bool_or("targetId"=${next} OR caller=${'agent:' + next}) AS cycle
    FROM branch GROUP BY root`
  if (path)
    return {
      link: { parentInvocationId: id, rootInvocationId: path.root },
      cycle: path.cycle,
      depth: path.depth + 1,
    }
}

export async function reserveDelegation(
  db: Database,
  spaceId: string,
  method: string,
  parent: Awaited<ReturnType<typeof delegation>>,
) {
  if (!parent || method === 'GetTask' || method === 'CancelTask') return
  if (parent.cycle) throw new GatewayError('CHAIN_CYCLE', codes.INTERNAL_ERROR)
  if (parent.depth > chainLimits.depth) throw new GatewayError('CHAIN_DEPTH', codes.INTERNAL_ERROR)
  // 入口本身占一次。条件与增量必须同一条 UPDATE，任何分支的未知结果都不能返还额度。
  const changed = await db.invocation.updateMany({
    where: {
      spaceId,
      id: parent.link.rootInvocationId,
      delegatedCalls: { lt: chainLimits.calls - 1 },
    },
    data: { delegatedCalls: { increment: 1 } },
  })
  if (!changed.count) throw new GatewayError('CHAIN_BUDGET', codes.INTERNAL_ERROR)
}
