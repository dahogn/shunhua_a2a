import type { Role } from './roles.ts'

// 模拟成绩仅用于交叉核对计算，和论文中的真实数据分开。
export const x = [56, 64, 69, 68, 71, 74, 79, 83, 86, 91]
export const y = [63, 78, 68, 71, 76, 73, 82, 71, 90, 91]
const sample = `另有 10 名学生的模拟成绩（百分制，按学生配对），允许 AI 辅助的作业 x=[${x}]，闭卷独立测验 y=[${y}]。列出两列均值和 Pearson 相关系数（保留三位小数），解释能否推断因果。模拟数据须与论文证据分开。`
const topic = '2023 年以来生成式 AI 对大学生编程学习的影响'

type Scenario = { role: Role; text: string; dois: number }

export const scenarios = {
  report: {
    role: 'report',
    text: `请为编程课程组写一份中文研究简报，主题是${topic}。核查两篇指定论文 10.34190/ejel.22.6.3380 和 10.3390/app14104115 的原始摘要与 DOI，对照研究设计、作业表现与独立测验结果，摘要中缺失的部分标明未报告。${sample}需要对主要论点和统计解释进行独立同行评审，附评审意见与具体修订，并交付经术语校对的英文摘要。全文约 1200 字。`,
    dois: 2,
  },
  bilingual: {
    role: 'reader',
    text: `请用中文综述${topic}，根据两篇英文实证研究的摘要比较学习成效的测量方式，附可核实的 DOI。可从 ChatGPT programming students performance 或 large language models programming education learning outcomes 等关键词入手。给出中英术语对照、简短英文摘要，并核对译文是否保留原研究的不确定性。`,
    dois: 2,
  },
  data: {
    role: 'data',
    text: `请核算一份编程课程实验记录并给出作业成绩频数图。${sample}草稿称“辅助作业的高分证明 AI 提高了独立能力”。请核对编程教学实证研究 10.3390/app14104115 的 DOI 和摘要，评估这一论断，给出可用于论文的修订段落。`,
    dois: 1,
  },
  review: {
    role: 'review',
    text: `请为投稿短稿出具审稿意见。原文称“使用 ChatGPT 必然提高每个学生的编程能力，相关系数达到 0.95。文献 10.3390/app14104115 支持这一因果解释。”请核对 DOI、研究设计与引文是否相符，独立复算下列数据，按严重性指出问题并给出修改稿。${sample}`,
    dois: 1,
  },
  conflict: {
    role: 'report',
    text: '两位作者对编程课是否开放 ChatGPT 有相反意见。一方引用 10.34190/ejel.22.6.3380 主张全面开放，另一方引用 10.3390/app14104115 主张全面禁用。核对原始摘要和 DOI，解释结论差异。请对初稿进行独立同行评审，按意见修订后再复核争议点，附两轮意见、修订内容及尚不能回答的问题。',
    dois: 2,
  },
} satisfies Record<string, Scenario>

export type ScenarioName = keyof typeof scenarios
