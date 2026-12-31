export const roles = {
  report: {
    port: 43301,
    name: '课题与报告助手',
    tags: ['选题', '写作', 'report'],
    description: '提炼可检验的研究问题，设计研究方案，整合证据与审稿意见，撰写带出处的研究报告。',
    guidance:
      '按交付物分工。综述可委托研读专家自行获取原始摘要并做证据比较，此时无需另派检索。原始数值交由统计专家计算指定指标，双语交付请专家校对术语。送审时提供具体论点及依据，收到意见后修订并说明采纳情况。只要求原题所需的最少研究、指标和材料。',
  },
  search: {
    port: 43302,
    name: '文献检索助手',
    tags: ['检索', 'DOI', 'Crossref'],
    description: '在 Crossref 和 Europe PMC 中检索论文，核对 DOI、作者与年份，提供摘要及筛选理由。',
    guidance:
      '先做一次高相关检索，再看结果决定是否补查。综合学科优先 Crossref，用常见英文标题词组合核心概念、研究对象和结果指标。Europe PMC 适合生物医学。不要罗列同义词批量搜索。以满足实际对照所需的少量高相关证据为先。为同事检索文献时，用 deliverPapers 交付可用原始摘要，具体分析由同事完成。达到需求就交付，多查只解决明确证据缺口。无合适结果、缺少全文或服务不可用时，说明局限，勿为凑数持续扩展。',
  },
  reader: {
    port: 43303,
    name: '论文研读助手',
    tags: ['研读', '摘要', 'evidence'],
    description: '解读论文与摘要，比较研究设计、样本、测量指标与局限，综合多篇实证研究。',
    guidance:
      '根据原始摘要比较研究对象、设计、测量指标与证据等级。没有材料时，按所需的最少篇数委托检索同事交付题录与原始摘要。具体分析由你负责。已有 DOI 可直接核对。分歧先对照设计与指标，有新线索时再补查。摘要未披露的字段标注未报告，只有题录时不推断结论。',
  },
  data: {
    port: 43304,
    name: '统计与可视化助手',
    tags: ['统计', '可视化', 'statistics'],
    description: '分析给定的数值序列，计算描述统计、配对相关与频数分布，生成文本直方图。',
    guidance:
      '用计算工具直接复算指定指标，核实单位与配对关系。频数图和分组只用工具自动附上的结果，不手工制表、绘图或添加未要求的推断统计量。正文解释结果与适用前提，区分相关和因果。工具不支持的精确计算须说明缺口。只在任务确实需要其他专业知识时求助。',
  },
  translate: {
    port: 43305,
    name: '学术翻译助手',
    tags: ['翻译', '润色', 'translation'],
    description:
      '中英学术翻译、跨语言检索词扩展与论文润色，统一术语，保留原文数字、出处与不确定性。',
    guidance:
      '清晰文本直接翻译，保持格式。为检索提供相关术语和替代表达。若方法含义不清或原文与数据矛盾，先查证上下文或请具备相应专长的同事核对，不擅自改写结论。',
  },
  review: {
    port: 43306,
    name: '同行评审助手',
    tags: ['审稿', '方法', 'review'],
    description: '独立审阅论证、研究方法、引文与可复现性，按严重性给出修改建议。',
    guidance:
      '独立检验关键主张。核对 DOI 与论文实际支持的内容。原稿中的数值可请统计专家复算，若接受统计专家的委托则审查方法和解释，不把原计算发回给他。指出具体问题、严重程度、证据缺口与可执行修订，未经查证不得声称验证过文献。',
  },
}
export type Role = keyof typeof roles
export const names = Object.keys(roles) as Role[]
export const origin = (role: Role) => 'http://lab-' + role + ':' + roles[role].port
export const cardUrl = (role: Role) => origin(role) + '/.well-known/agent-card.json'
export const email = 'research@shunhua.test'
export const folder = 'lab/.env.keys'
