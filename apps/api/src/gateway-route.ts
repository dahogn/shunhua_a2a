import { ForbiddenException, HttpException, Logger, NotFoundException } from '@nestjs/common'
import { service, type Card, type Channel } from '@shunhua/a2a'
import { operations } from '@shunhua/contracts'
import { catalog } from './catalog.js'
import type { authenticate } from './credentials.js'
import type { Prisma } from './generated/prisma/client.js'
import { traceContext } from './trace.js'

type Caller = Awaited<ReturnType<typeof authenticate>>
export async function resolveTarget(
  tx: Prisma.TransactionClient,
  spaceId: string,
  targetId: string,
  { caller, callerName, membership }: Caller,
  operation: 'discover' | 'invoke' = 'invoke',
) {
  const target = await (
    await catalog(tx, spaceId, { membership, caller })
  ).target(targetId, operation)
  return {
    ...target,
    route: { spaceId, caller, callerName, targetId, targetName: target.card.name },
  }
}

export async function admission(
  tx: Prisma.TransactionClient,
  spaceId: string,
  targetId: string,
  identity: Caller,
  clientBinding: Channel['binding'],
  method: unknown,
  traceparent?: string,
) {
  const startedAt = new Date()
  try {
    return await resolveTarget(tx, spaceId, targetId, identity)
  } catch (error) {
    if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) throw error
    // 只有同空间真实服务与已认证调用方可以留下记录。拒绝的正文和任意方法名都不落库。
    const { caller, callerName, membership } = identity
    const target = await tx.agent.findUnique({
      where: { id: targetId, spaceId, space: membership, cardUrl: { not: null } },
      select: { name: true, card: true, snapshotId: true, lastChangeId: true },
    })
    if (!target?.card) throw error
    const endpoint = service(target.card as Card)
    const finishedAt = new Date()
    await tx.invocation.create({
      data: {
        spaceId,
        caller,
        callerName,
        targetId,
        targetName: target.name,
        ...traceContext(traceparent).fields,
        upstreamVersion: endpoint.protocolVersion,
        agentVersion: (target.card as Card).version,
        snapshotId: target.snapshotId,
        changeId: target.lastChangeId,
        clientBinding,
        upstreamBinding: endpoint.protocolBinding,
        method: operations.find((name) => name === method) ?? 'Invalid',
        startedAt,
        finishedAt,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        status: 'ERROR',
        bodyRemoved: true,
        failure: error instanceof ForbiddenException ? 'FORBIDDEN' : 'TARGET_UNAVAILABLE',
      },
      select: { id: true },
    })
    return error
  }
}

// 在事务提交后交给传输层返回原有 HTTP / gRPC 状态。
export function admitted(target: Awaited<ReturnType<typeof admission>>) {
  if (target instanceof HttpException) throw target
  return target
}

export function gatewayDiagnostic(binding: Channel['binding'], status: number) {
  // 不记录路径、异常对象、请求头、跟踪标识或自报身份。
  Logger.warn(`Gateway ${binding} rejected (${status})`)
}
