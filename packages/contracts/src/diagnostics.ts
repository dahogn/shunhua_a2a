export const diagnostics = {
  DNS: '域名解析失败，请检查域名及网关的 DNS 配置。',
  CONNECTION: '连接失败，请检查服务进程、监听地址、端口和网络连通性。',
  TIMEOUT: '请求超时，请检查网络延迟与服务负载，重试前确认任务进度。',
  CONNECT_TIMEOUT: '连接上游超时，请核对地址、网络和 TLS 配置。',
  FIRST_FRAME_TIMEOUT: '等待首个响应超时，服务可能已受理请求，请先核对任务进度。',
  IDLE_TIMEOUT: '等待后续事件超时，请用原调用身份查询任务进度。',
  RATE_LIMIT: '请求频率达到上限，网关未转发，请稍后再试。',
  CONCURRENCY_LIMIT: '并发请求达到上限，网关未转发，请等待已有调用结束。',
  CIRCUIT_OPEN: '上游连续出现连接或响应故障，已暂停转发。请检查服务连通性，探测成功后自动恢复。',
  CHAIN_CYCLE: '本次委托将回到当前分支的上游，网关已阻止转发。请检查委托关系。',
  CHAIN_DEPTH: '委托深度达到上限，网关已阻止转发。请减少嵌套调用。',
  CHAIN_BUDGET: '本次委托链的调用次数已用完，网关已阻止转发。请减少重复或并行调用。',
  POLICY: '网络策略限制，请联系管理员核对卡片和接口的地址放行规则。',
  AUTH: '上游认证失败，请联系服务维护者核对访问凭证和权限。',
  UPSTREAM_DENIED: '上游拒绝授权（403），请核对服务账号权限和授权范围。',
  TOKEN: '获取上游令牌失败，请核对令牌地址、客户端凭证和授权范围。',
  TLS: '安全连接失败，请检查证书、域名与可信证书链。',
  PROTOCOL: '协议异常，请检查上游 A2A 接口、响应格式和流式配置。',
  HTTP: '上游服务异常，请检查接口路径及服务端运行日志。',
  CARD: '卡片无效，请检查 A2A 卡片内容与访问地址。',
  CHANGED: '服务卡片已变更，请负责人核对并同步卡片。',
  REQUEST: '请求被拒绝，请核对参数、协议版本和任务归属。',
  FORBIDDEN: '调用身份未获授权，请向空间管理员核对服务访问权限。',
  TARGET_UNAVAILABLE: '服务不可用，请联系负责人核对启用状态与卡片。',
  TASK: '任务失败或被拒绝，请检查输入及服务支持的能力。',
  UPSTREAM: '上游返回 A2A 错误，请核对请求参数及服务支持的操作。',
  INTERRUPTED: '网关未能确认调用结束，请核对原任务和网关运行日志。',
  DISCONNECTED: '客户端已断开，请检查网络或查询已有任务。',
} as const
export type Failure = keyof typeof diagnostics
export type Check = 'OK' | Failure | null
export type ServiceHealth = {
  status: '正常' | '异常' | '离线' | '未知' | '已停用'
  checkedAt: string | null
  card: Check
  rpc: Check
  lastCall: { at: string; failure: Failure | null } | null
}
