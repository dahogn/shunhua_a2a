export const invocationStatuses = {
  OK: '成功',
  FAILED: '任务失败',
  RUNNING: '进行中',
  ERROR: '请求失败',
  DISCONNECTED: '连接中断',
} as const

// 仅列出平台主动公开的提示。用户输入、上游正文和原始报文不经过此表。
export const englishMessages = {
  找不到目标服务: 'Target service not found',
  请检查服务访问规则: 'Check the service access rules',
  '访问规则已变更，请刷新后重试': 'Access rules changed. Refresh and try again.',
  身份重复或不属于该空间: 'A caller is duplicated or does not belong to this space',
  请检查通信关系和正文权限:
    'Check the permissions for viewing call relationships and reading content',
  请先指定服务的默认规则: 'Set the default service rule first',
  用户查询条件无效: 'Invalid user filters',
  注册时间范围无效: 'Invalid registration date range',
  '单次最多导出 10,000 人，请缩小筛选范围':
    'You can export up to 10,000 users at a time. Narrow your filters.',
  用户不存在: 'User not found',
  日志查询条件无效: 'Invalid log filters',
  '请核对姓名、邮箱、临时密码（8 至 128 位）和资料长度':
    'Check the name, email, temporary password (8 to 128 characters) and profile field lengths',
  该邮箱已注册: 'This email address is already registered',
  '每次可管理 1 至 100 名用户，请检查停用条件':
    'Select 1 to 100 users and check the conditions for disabling accounts',
  不能停用自己的账号: 'You cannot disable your own account',
  停用截止时间需晚于当前时间: 'The end of the suspension must be in the future',
  '请仅选择未离开的普通用户，刷新后重试':
    'Select only regular users who have not been offboarded. Refresh and try again.',
  该用户已离开: 'This user has left',
  '请检查资料长度、角色或停用条件': 'Check the profile field lengths, role and account status',
  仅可要求正常的普通用户修改密码:
    'Only active regular users can be required to change their password',
  不能修改自己的平台角色: 'You cannot change your own platform role',
  请先恢复账号再修改平台角色: 'Enable the account before changing its platform role',
  '平台角色已变更，请刷新': 'The platform role changed. Refresh the page.',
  请指定会话或个人密钥: 'Select a session or personal key',
  '登录账号已更改，请刷新页面': 'Your account has changed. Refresh the page.',
  请选择要退出的其他登录会话: 'Select another session to sign out of',
  会话不存在: 'Session not found',
  个人密钥不存在: 'Personal key not found',
  需要平台管理员权限: 'Platform admin privileges required',
  智能体不存在: 'Agent not found',
  仅当前负责人可修改配置: 'Only the current maintainer can change these settings',
  该空间已接入此卡片地址: 'This card URL is already registered in this space',
  '智能体不存在或已变更，请刷新': 'The agent was removed or changed. Refresh the page.',
  找不到可检测的服务: 'No service available to check',
  尚未同步卡片: 'The card has not been synced yet',
  '认证配置已变更，请重新预览': 'Authentication settings changed. Preview the card again.',
  请检查智能体名称和描述: 'Check the agent name and description',
  身份信息不能包含密钥: 'Identity details must not contain keys',
  '请使用 Connector 在本机确认卡片': 'Use Connector to confirm the card on the local machine',
  尚未配置上游凭证: 'No upstream credentials configured',
  状态无效: 'Invalid status',
  你已负责此智能体: 'You already manage this agent',
  姓名不能包含密钥: 'Names must not contain keys',
  '姓名长度应为 1 至 64 个字符': 'Use 1 to 64 characters for the name',
  请先配置平台邮件服务: 'Configure the platform email service first',
  账号已停用: 'Account disabled',
  请先修改初始密码: 'Change your temporary password first',
  仅可修改显示名称: 'You can only change the display name',
  新密码不能与当前密码相同: 'The new password must differ from the current password',
  你不是该空间的成员: 'You are not a member of this space',
  画布时间范围无效: 'Invalid time range for the topology',
  结束时间应晚于开始时间: 'The end time must be after the start time',
  调用分布查询条件无效: 'Invalid filters for the call distribution',
  时区无效: 'Invalid time zone',
  未获准调用此服务: 'You do not have permission to call this service',
  未获准阅读正文: 'You do not have permission to read message content',
  该空间内的服务不可用: 'The service is unavailable in this space',
  搜索词无效: 'Invalid search term',
  尚未绑定卡片: 'No card linked yet',
  '请核对空间成员、智能体负责人和启用状态':
    'Check space membership, agent ownership and whether the agent is enabled',
  请检查连接请求: 'Check the connection request',
  请检查绑定请求: 'Check the binding request',
  '请核对 Client 状态与密钥': 'Check the Client status and key',
  '请检查回环地址、卡片和首个 A2A 1.0 JSON-RPC 接口':
    'Check the loopback address, card and first A2A 1.0 JSON-RPC interface',
  '密钥期限应为 1 秒至 365 天或长期有效':
    'Choose a key lifetime of 1 second to 365 days or no expiration',
  '密钥不可查看，请刷新或重置': 'Cannot reveal the key. Refresh the page or rotate it.',
  '密钥无法解密，请联系管理员检查主密钥':
    'Cannot decrypt the key. Ask an admin to check the master key.',
  '密钥已到期，请重置': 'The key expired. Rotate it to continue.',
  '已添加 Client': 'Client already added',
  '请先添加 Client': 'Add a Client first',
  智能体已停用: 'Agent disabled',
  账号不存在: 'Account not found',
  请先撤销平台管理员权限: 'Remove platform admin privileges first',
  '待交接的资源已变化，请刷新': 'The resources to transfer changed. Refresh the page.',
  请选择接任成员: 'Choose a new maintainer',
  请选择其他在职成员及要交接的资源: 'Select another active member and the resources to transfer',
  接任人必须是本空间的正常成员: 'The recipient must be an active member of this space',
  '空间角色已变化，请刷新': 'The space role changed. Refresh the page.',
  '智能体负责人已变化，请刷新': 'The agent maintainer changed. Refresh the page.',
  请核对邮箱并填写原因: 'Check the email address and enter a reason',
  '邮箱不匹配，请核对账号': 'The email address does not match. Check the account.',
  请输入有效的邮箱: 'Enter a valid email address',
  '邮件发送失败，请检查邮件服务后重试':
    'Email delivery failed. Check the email service and try again.',
  邮箱验证链接无效: 'Invalid email verification link',
  '验证失败，请检查链接是否过期、邮箱是否可用后重试':
    'Verification failed. Check that the link is still valid and the email address is available.',
  '请先关闭登录邮箱验证，并将注册方式改为开放或关闭注册':
    'Turn off email verification and set registration to open or closed first',
  邮件服务尚未配置: 'Email service not configured',
  '请检查注册方式和域名，每个域名仅填写 @ 后的部分':
    'Check the registration policy and domains. Enter only the part after @ for each domain.',
  '请先在「设置 → 个人资料」验证自己的邮箱，以免下次无法登录':
    'Verify your email under Settings → Profile first to keep access to your account',
  请先开放注册或启用仅邀请注册: 'Enable open or invite-only registration first',
  邀请邮箱不在允许注册的域名内: 'The invitation email domain is not allowed for registration',
  邀请不存在或已使用: 'Invitation not found or already used',
  仅支持正常账号: 'An active account is required',
  该邮箱已验证: 'This email is already verified',
  请先验证原邮箱: 'Verify your current email address first',
  邮箱已被使用: 'This email address is already in use',
  平台已关闭注册: 'Registration is closed',
  请使用允许的邮箱域名注册: 'Use an email address from an allowed domain',
  请使用与邮箱匹配的有效邀请链接注册: 'Use a valid invitation link for this email address',
  '请先同步 Server': 'Sync the Server first',
  表单配置无效: 'Invalid form settings',
  '卡片已变更，请重新打开表单配置': 'The card changed. Reopen the form settings.',
  请选择已有技能中缺少定义的输入格式:
    'Select an input format without a definition for an existing skill',
  '请提供有效的对象 Schema 和明确的字段类型，检查必填项及不支持的关键字':
    'Provide a valid object schema with explicit field types. Check required fields and unsupported keywords.',
  找不到调用记录: 'Call not found',
  查询条件无效: 'Invalid filters',
  '邮件配置已变化，请刷新后重试': 'Email settings changed. Refresh and try again.',
  '请检查 SMTP 服务器、端口、账号和发件人格式':
    'Check the SMTP host, port, username and sender format',
  '请填写 SMTP 登录账号': 'Enter the SMTP username',
  '请填写密码或授权码。更换服务器、端口、加密方式或账号后需重新输入。':
    'Enter a password or app password. Reenter it if you change the server, port, encryption or username.',
  内网邮件服务器需由部署人员放行对应的主机和端口:
    'Ask the operator to allow the internal SMTP host and port',
  'SMTP 登录失败，请检查账号及密码或授权码':
    'SMTP sign-in failed. Check the username and password or app password.',
  '邮件被拒收，请检查发件地址、收件邮箱及服务商发信权限':
    'Email rejected. Check the sender, recipient and your provider’s sending permissions.',
  'SMTP 连接失败，请检查服务器、端口、加密方式及证书':
    'SMTP connection failed. Check the server, port, encryption and certificate.',
  搜索条件无效: 'Invalid search filters',
  '请输入 1 至 100 个字符的会话标题或设置归档状态':
    'Enter a conversation title of 1 to 100 characters or set the archive status',
  正文留存策略禁止保存该会话的标题:
    'The retention policy prevents saving a title for this conversation',
  找不到对话: 'Conversation not found',
  '会话仍在执行，请稍后再删除':
    'This conversation is still running. Wait for it to finish before deleting.',
  空间不存在: 'Space not found',
  '空间设置已变化，请重新打开窗口核对留存期限':
    'Space settings changed. Reopen the dialog and check the retention period.',
  '无法读取上游凭证，请重新配置': 'Cannot read upstream credentials. Configure them again.',
  '初始卡片地址已变更，请重新核准': 'The initial card URL changed. Approve it again.',
  卡片地址不能包含凭证: 'Card URLs must not contain credentials',
  '上游卡片包含凭证，请检查配置':
    'The upstream card contains credentials. Check the configuration.',
  '上游卡片已变化，请重新预览': 'The upstream card changed. Preview it again.',
  请重新核准扩展卡片地址并预览: 'Approve the extended card URL again and preview the card',
  '上游接口地址与授权地址不符，请重新预览':
    'The upstream endpoint differs from the authorized address. Preview the card again.',
  '请输入 1 至 64 个字符的单行空间名称': 'Enter a single-line space name of 1 to 64 characters',
  '请检查展示设置，空间简介最多 160 个字符':
    'Check the listing settings. The description can have up to 160 characters.',
  '空间展示信息已变化，请重新打开并核对':
    'The listing has changed. Reopen it and check the details.',
  空间搜索条件无效: 'Invalid space search',
  '空间名称、简介和申请说明不能包含密钥':
    'Space names, descriptions and join requests cannot contain keys',
  '申请说明最多 200 个字符': 'The message can have up to 200 characters',
  '你已收到邀请，请在空间邀请中处理':
    'You already have an invitation. Review it under Space invitations.',
  申请正在审核中: 'Your request is pending review',
  '该用户已提交申请，请在加入申请中处理':
    'This user has already applied. Review their request under Join requests.',
  加入申请不存在或已处理: 'Join request not found or already processed',
  '该账号不可用，无法加入空间': 'This account is unavailable and cannot join the space',
  请指定统计起点: 'Specify the start time for these statistics',
  请选择有效的正文留存期限: 'Select a valid retention period for content',
  '名称不一致，请重新确认当前空间名称': 'The name does not match. Check the current space name.',
  '有网关请求正在进行，请等待请求结束后再删除':
    'Gateway requests are in progress. Wait for them to finish before deleting.',
  '未找到可邀请的账号，请确认对方已注册':
    'Account not found. Check that the person has registered.',
  该用户已在空间内: 'This user is already a member of the space',
  已邀请该用户: 'This user has already been invited',
  邀请不存在或已失效: 'Invitation not found or expired',
  请选择正常的空间成员: 'Select an active space member',
  角色无效: 'Invalid role',
  找不到可修改的成员: 'No eligible member found',
  隧道授权不可用: 'Tunnel authorization is unavailable',
  '已有 Connector 在连接': 'Another Connector is already connecting',
  '必需扩展需要可公开协商的 HTTPS 标识。':
    'A required extension needs a publicly negotiable HTTPS identifier.',
  '地址返回的内容不是有效的 A2A Agent Card': 'The address did not return a valid A2A Agent Card',
  '无法连接到 Agent Card，请检查地址和服务状态':
    'Cannot reach the Agent Card. Check the address and service status.',
  '请填写不含凭证、查询参数或片段的 HTTP(S) 卡片地址':
    'Enter an HTTP(S) card URL without credentials, query parameters or a fragment',
  '该地址受网络策略限制，请使用公网地址或联系管理员':
    'Network policy blocks this address. Use a public address or contact an admin.',
  '获取 Agent Card 失败，请检查地址和访问权限':
    'Could not read the Agent Card. Check the address and access permissions.',
  'Agent Card 超过 512 KiB': 'Agent Card exceeds 512 KiB',
  'OAuth 超过 512 KiB': 'OAuth response exceeds 512 KiB',
  '双向 TLS 需要 HTTPS 地址': 'Mutual TLS requires an HTTPS URL',
  '请使用 HTTPS 或已放行的内网地址': 'Use HTTPS or an approved internal endpoint',
  'OAuth 令牌地址需要 HTTPS，测试时可使用已放行的回环地址':
    'Use HTTPS for the OAuth token endpoint. An approved loopback address is allowed for testing.',
  'gRPC 需要通过元数据传递认证信息': 'Use gRPC metadata to send credentials',
  '无法连接到 gRPC 服务': 'Cannot connect to the gRPC service',
  '上游 gRPC 认证失败': 'Upstream gRPC authentication failed',
  '上游 gRPC 访问被拒绝': 'Upstream gRPC access denied',
  扩展卡片接口未经授权: 'Extended card endpoint not authorized',
  扩展卡片包含凭证: 'The extended card contains credentials',
  '上游拒绝获取扩展卡片，请核对权限和服务配置':
    'The upstream service denied access to the extended card. Check permissions and service settings.',
  上游返回的扩展卡片响应无效: 'The upstream service returned an invalid extended card response',
  无法连接到扩展卡片接口: 'Cannot reach the extended card endpoint',
  '域名解析失败，请检查域名及网关的 DNS 配置。':
    'DNS resolution failed. Check the hostname and the gateway’s DNS settings.',
  '连接失败，请检查服务进程、监听地址、端口和网络连通性。':
    'Connection failed. Check the service process, listening address, port and network connectivity.',
  '请求超时，请检查网络延迟与服务负载，重试前确认任务进度。':
    'Request timed out. Check network latency, service load and task progress before retrying.',
  '连接上游超时，请核对地址、网络和 TLS 配置。':
    'Upstream connection timed out. Check the address, network and TLS settings.',
  '等待首个响应超时，服务可能已受理请求，请先核对任务进度。':
    'Timed out waiting for the first response. The service may have accepted the request. Check task progress first.',
  '等待后续事件超时，请用原调用身份查询任务进度。':
    'Timed out waiting for the next event. Check task progress using the original caller identity.',
  '请求频率达到上限，网关未转发，请稍后再试。':
    'Rate limit reached. The gateway did not forward the request. Try again later.',
  '并发请求达到上限，网关未转发，请等待已有调用结束。':
    'Concurrency limit reached. The gateway did not forward the request. Wait for existing calls to finish.',
  '上游连续出现连接或响应故障，已暂停转发。请检查服务连通性，探测成功后自动恢复。':
    'Forwarding paused after repeated upstream connection or response failures. Check connectivity. Forwarding resumes after a successful check.',
  '本次委托将回到当前分支的上游，网关已阻止转发。请检查委托关系。':
    'The gateway blocked a delegation back to an upstream service in the current branch. Check the delegation chain.',
  '委托深度达到上限，网关已阻止转发。请减少嵌套调用。':
    'The gateway blocked forwarding at the delegation depth limit. Reduce nested calls.',
  '本次委托链的调用次数已用完，网关已阻止转发。请减少重复或并行调用。':
    'The gateway blocked forwarding because this delegation chain used its call budget. Reduce repeated or parallel calls.',
  '网络策略限制，请联系管理员核对卡片和接口的地址放行规则。':
    'Network policy blocked the request. Ask an admin to check the allowed card and endpoint URLs.',
  '上游认证失败，请联系服务维护者核对访问凭证和权限。':
    'Upstream authentication failed. Ask the service maintainer to check credentials and permissions.',
  '安全连接失败，请检查证书、域名与可信证书链。':
    'Secure connection failed. Check the certificate, domain and chain of trust.',
  '协议异常，请检查上游 A2A 接口、响应格式和流式配置。':
    'Protocol error. Check the upstream A2A endpoint, response format and streaming settings.',
  '上游服务异常，请检查接口路径及服务端运行日志。':
    'Upstream service error. Check the endpoint path and server logs.',
  '卡片无效，请检查 A2A 卡片内容与访问地址。': 'Invalid card. Check the A2A card and its URL.',
  '服务卡片已变更，请负责人核对并同步卡片。':
    'The service card changed. Ask the maintainer to review and sync it.',
  '请求被拒绝，请核对参数、协议版本和任务归属。':
    'Request rejected. Check the parameters, protocol version and task ownership.',
  '调用身份未获授权，请向空间管理员核对服务访问权限。':
    'Caller not authorized. Ask a space admin to check service permissions.',
  '服务不可用，请联系负责人核对启用状态与卡片。':
    'Service unavailable. Ask the maintainer to check the card and whether the service is enabled.',
  '任务失败或被拒绝，请检查输入及服务支持的能力。':
    'Task failed or was rejected. Check the input and service capabilities.',
  '上游返回 A2A 错误，请核对请求参数及服务支持的操作。':
    'The upstream service returned an A2A error. Check the parameters and supported operations.',
  '网关未能确认调用结束，请核对原任务和网关运行日志。':
    'The gateway could not confirm completion. Check the original task and gateway logs.',
  '客户端已断开，请检查网络或查询已有任务。':
    'The client disconnected. Check the network or query the existing task.',
  '扩展卡片认证失败，请检查上游凭证':
    'Extended card authentication failed. Check the upstream credentials.',
  '初始卡片认证失败，请检查上游凭证':
    'Initial card authentication failed. Check the upstream credentials.',
  '扩展卡片需要认证，请配置上游凭证':
    'The extended card requires authentication. Configure upstream credentials.',
  '初始卡片需要认证，请配置上游凭证':
    'The initial card requires authentication. Configure upstream credentials.',
  '扩展卡片访问被拒绝，请检查上游权限':
    'Access to the extended card was denied. Check upstream permissions.',
  '初始卡片访问被拒绝，请检查上游权限':
    'Access to the initial card was denied. Check upstream permissions.',
  '请填写 Agent Card 地址': 'Enter the Agent Card URL',
  '上游拒绝授权（403），请核对服务账号权限和授权范围。':
    'Upstream access denied (403). Check service account permissions and scopes.',
  '获取上游令牌失败，请核对令牌地址、客户端凭证和授权范围。':
    'Upstream token request failed. Check the token URL, client credentials and scopes.',
  '请检查上游认证参数和接收地址，不能使用平台密钥':
    'Check authentication settings and destinations. Platform keys are not allowed.',
  凭证与卡片声明的认证要求不匹配:
    'The credentials do not meet the authentication requirements declared by the card.',
  '请核对凭证组合、参数位置和目标协议':
    'Check the credentials, their locations and the target protocol.',
  '请检查客户端证书、私钥和有效期':
    'Check the client certificate, private key and validity period.',
  '上游强制认证要求无法满足，请检查认证方式与接口协议。':
    'The required authentication is unsupported. Check the schemes and protocol.',
  待接管: 'Unassigned',
  结构化数据: 'Structured data',
  文件分析: 'File analysis',
} as const

export function transferRequired(owners: number, agents: number, english: boolean) {
  if (!english) return `请先交接 ${owners} 个空间和 ${agents} 个智能体`
  const pending = [
    owners && `${owners} ${owners === 1 ? 'space' : 'spaces'}`,
    agents && `${agents} ${agents === 1 ? 'agent' : 'agents'}`,
  ].filter(Boolean)
  return `Transfer ownership of ${pending.join(' and ')} first.`
}

export type PlatformMessage = keyof typeof englishMessages

export function isPlatformMessage(value: unknown): value is PlatformMessage {
  return typeof value === 'string' && Object.hasOwn(englishMessages, value)
}

// 审计记录保留写入时的操作、详情和原因，展示与搜索共用操作名称。
export const auditActions = {
  设置上游凭证: 'Configured upstream credentials',
  更换上游凭证: 'Rotated upstream credentials',
  移除上游凭证: 'Removed upstream credentials',
  设置服务权限: 'Changed service permissions',
  导出用户: 'Exported users',
  创建用户: 'Created user',
  停用账号: 'Disabled account',
  恢复账号: 'Enabled account',
  要求下次登录修改密码: 'Required password change at next sign-in',
  变更平台角色: 'Changed platform role',
  编辑资料: 'Edited profile',
  强制退出登录: 'Ended user sessions',
  撤销个人密钥: 'Revoked personal keys',
  资源交接: 'Transferred resources',
  删除账号: 'Deleted account',
  正式离开: 'Offboarded user',
  定时恢复账号: 'Re-enabled account on schedule',
  '发送 SMTP 测试邮件': 'Sent SMTP test email',
  配置邮件服务: 'Configured email service',
  移除邮件服务: 'Removed email service',
  变更注册策略: 'Changed registration policy',
  发起注册邀请: 'Sent registration invitation',
  撤回注册邀请: 'Revoked registration invitation',
  申请修改邮箱: 'Requested email change',
  发起邮箱验证: 'Requested email verification',
  申请重置密码: 'Requested password reset',
  转让空间所有权: 'Transferred space ownership',
} as const
