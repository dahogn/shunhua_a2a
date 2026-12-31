import { articles, categories } from './i18n/en/guide.js'

function section(label, items) {
  return { label, items }
}

function chapter(label, entries) {
  return section(
    label,
    entries.map(([id, label, goal]) => ({ id, label, goal })),
  )
}

// 发布清单同时决定阅读顺序、原文范围和 AI 索引。
const guide = [
  chapter('开始使用', [
    ['index', '什么是 Shunhua？', '按角色找到部署、试用和接入路径'],
    ['quickstart', '调用第一个智能体', '从在线体验发送消息并核对网关调用记录'],
    [
      'concepts/architecture',
      '系统架构',
      '理解网关、控制台与 Connector 的职责，以及一条请求的授权和记录过程',
    ],
  ]),
  chapter('使用指南', [
    ['platform/spaces', '空间与成员', '确认服务共享范围、成员权限和交接流程'],
    ['platform/identity', '调用身份与凭证', '选择调用身份，配置空间密钥并核对调用归属'],
    ['platform/discover', '服务发现', '搜索服务并取得目标的网关卡片'],
    ['platform/observe', '调用拓扑与调用记录', '从调用拓扑定位请求，核对报文和任务状态'],
  ]),
  section('开发指南', [
    chapter('接入智能体', [
      [
        'guides/existing-agents',
        '接入原理与架构图',
        '对照 A2A 直连与网关路径，理解目录、Connector 和调用拓扑的作用',
      ],
      [
        'concepts/what-is-a2a',
        'A2A Server 与 Client',
        '判断程序需要接收请求、发起调用还是兼任两种角色',
      ],
      ['guides/choose', '如何选择接入方式', '根据已有 A2A 能力和网关可达性选择接入方式'],
    ]),
    chapter('已支持 A2A 协议', [
      ['platform/register', '直接接入 Server', '提交网关可达的卡片，配置上游认证并验证调用'],
      [
        'guides/connector',
        '通过 Connector 接入',
        '通过反向连接共享本机 A2A Server，按需为 Client 启用出站代理',
      ],
      [
        'guides/connect-client',
        '接入 Client',
        '为现有 Client 配置调用身份、目标网关卡片并核对调用记录',
      ],
    ]),
    chapter('尚未支持 A2A 协议', [
      [
        'guides/adapt',
        '为已有智能体适配 A2A',
        '沿用现有语言和框架，为业务函数或接口补齐所需的 A2A 能力',
      ],
      ['guides/build-server', '开发 A2A Server', '声明 Agent Card，处理请求并验证返回的消息或任务'],
      ['guides/build-client', '开发 A2A Client', '读取卡片，构造 A2A 请求并处理响应和任务'],
      [
        'guides/ai-integration',
        '使用 AI 编程助手完成接入',
        '为编程助手明确接入目标、修改范围和验收步骤',
      ],
    ]),
    chapter('开发示例', [
      [
        'guides/starter',
        'Node.js 待办清单助手',
        '用 Node.js 模板发布待办清单助手，委托另一个智能体处理消息',
      ],
      [
        'examples/python',
        'Python 题录查询助手',
        '运行 Python 服务端和客户端，对照本机直连与通过网关查询题录的结果',
      ],
    ]),
    chapter('进阶开发', [
      ['guides/autonomous-agent', '动态发现与调用', '在调用方实现目录查询、服务选择和调用控制'],
    ]),
  ]),
  chapter('API 参考', [
    ['concepts/how-it-works', '消息、任务与产物', '理解 A2A 消息、任务状态与产物的关系'],
    ['reference/catalog', '空间目录与网关卡片', '通过目录接口查询智能体和卡片地址'],
    ['reference/gateway', '网关与任务操作', '发送普通或流式请求，跟踪任务并排查错误'],
    ['reference/compatibility', '协议兼容性', '核对协议版本、传输方式和工具验证范围'],
  ]),
  chapter('协作案例', [
    ['examples/team', '两个团队共享服务', '用 Connector 和直接注册完成委托，由第三位成员复核'],
    ['examples/research-lab', 'Research Lab 多级调用', '通过任务 ID 核对多级调用关系及产物'],
  ]),
  chapter('部署与运维', [
    ['deployment/install', '单机私有部署', '完成首次安装、管理员设置与示例服务验证'],
    ['deployment/network', '网络与网关配置', '设置站点入口、内网服务访问、限额与超时'],
    ['deployment/operations', '升级、备份与恢复', '备份数据、验证恢复并安排跨团队试用'],
  ]),
]

export function edition(english) {
  const root = english ? '/docs/en/' : '/docs/'
  const pages = []
  function localize(items, parents = []) {
    return items.map(({ id, label, goal, items }) => {
      if (items) {
        if (english) label = categories[label]
        return { label, items: localize(items, [...parents, label]) }
      }
      if (english) [label, goal] = articles[id]
      const url = id === 'index' ? root : root + id + '/'
      const page = { id, url, label, goal, parents }
      pages.push(page)
      return page
    })
  }
  const sidebar = localize(guide)
  return {
    english,
    root,
    sidebar,
    pages,
    source: english ? 'i18n/en/docs' : '../../docs',
    lang: english ? 'en' : 'zh-CN',
    name: english ? 'Shunhua Docs' : 'Shunhua 文档中心',
    index: english ? '/docs/en/llms.txt' : '/llms.txt',
  }
}
