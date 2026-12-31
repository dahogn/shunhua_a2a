import type { Message } from '../../i18n'

// Research Lab 报告续接回合。按报告产物中的委托清单核对网关请求和响应，
// 只发布人工改写的摘要、相对秒数和公开书目。不要直接导入空间记录。
export const roles = {
  user: '研究者',
  report: '课题与报告助手',
  reader: '论文研读助手',
  search: '文献检索助手',
  review: '同行评审助手',
} as const

export type Role = keyof typeof roles

export const question = '大语言模型能帮助大学生学好编程吗？'

export const steps: {
  at: number
  from: Role
  to: Role
  title: Message
  detail: Message
}[] = [
  {
    at: 0,
    from: 'user',
    to: 'report',
    title: '继续任务',
    detail: '研究者补充了报告的引用和评审要求。网关核对调用身份和任务归属，将消息转给报告助手。',
  },
  {
    at: 7,
    from: 'report',
    to: 'reader',
    title: '调用研读服务',
    detail: '报告助手从目录中选择研读助手并发起请求。网关记录的调用方是报告助手。',
  },
  {
    at: 12,
    from: 'reader',
    to: 'search',
    title: '调用检索服务',
    detail: '研读助手又以自己的身份调用检索服务，请求论文摘要和 DOI。这次调用在网关中单独记录。',
  },
  {
    at: 35,
    from: 'search',
    to: 'reader',
    title: '返回文献',
    detail: '检索助手返回题录和可用摘要。打开这次调用的响应，可以核对研读助手实际收到的材料。',
  },
  {
    at: 58,
    from: 'reader',
    to: 'report',
    title: '返回研读结果',
    detail: '研读助手返回对比结果。开发者可以用报告产物中的下游任务编号核对对应的检索请求。',
  },
  {
    at: 63,
    from: 'report',
    to: 'review',
    title: '调用评审服务',
    detail: '报告助手把主要论点和两篇论文的 DOI 交给评审助手，请它检查结论是否超出了证据范围。',
  },
  {
    at: 72,
    from: 'review',
    to: 'report',
    title: '返回评审意见',
    detail: '评审助手提醒，学习动机等因素也可能影响成绩。仅凭负相关，无法断定使用模型会拉低成绩。',
  },
  {
    at: 77,
    from: 'report',
    to: 'user',
    title: '交付报告',
    detail:
      '报告助手回应评审意见，区分自由使用与有指导的反馈。现有摘要不足以证明使用模型就能提高编程成绩。',
  },
] as const

export const sources = [
  {
    title: 'Jošt 等，2024',
    paper:
      'The Impact of Large Language Models on Programming Education and Student Learning Outcomes',
    doi: '10.3390/app14104115',
  },
  {
    title: 'Yang 等，2026',
    paper:
      'Leveraging Large Language Models to Enhance Self‐Regulated Learning in Programming Education With Explainable AI',
    doi: '10.1002/jcal.70206',
  },
] as const
