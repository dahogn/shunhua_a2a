// 查询和计数共用范围。关联标识也只从同空间获授权的父调用投影。
export function visibleInvocations(spaceId: string, unobserved: string[]) {
  const where = { spaceId, targetId: { notIn: unobserved } }
  return {
    where,
    select: {
      id: true,
      spaceId: true,
      caller: true,
      callerName: true,
      targetId: true,
      targetName: true,
      traceId: true,
      spanId: true,
      parentSpanId: true,
      forwardedAt: true,
      firstResponseAt: true,
      rpcCode: true,
      method: true,
      upstreamVersion: true,
      agentVersion: true,
      snapshotId: true,
      changeId: true,
      clientBinding: true,
      upstreamBinding: true,
      startedAt: true,
      durationMs: true,
      status: true,
      taskState: true,
      failure: true,
      finishedAt: true,
      parentInvocation: { where, select: { id: true } },
    } as const,
  }
}

export function projectInvocation<T extends { parentInvocation: { id: string } | null }>({
  parentInvocation,
  ...row
}: T) {
  return { ...row, parentInvocationId: parentInvocation?.id ?? null }
}
