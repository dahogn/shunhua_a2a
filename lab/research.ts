import {
  mean,
  median,
  min,
  max,
  sampleStandardDeviation,
  sampleCorrelation,
  sampleCovariance,
} from 'simple-statistics'
import { z } from 'zod'
import { setTimeout as delay } from 'node:timers/promises'

const clean = (s?: string) =>
  s
    ?.replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
export const reference = z.object({
  doi: z
    .string()
    .regex(/^10\.\d{4,9}\/\S+$/i)
    .max(200),
  title: z.string().min(1).max(600),
  year: z.string().max(10),
  authors: z.string().max(400),
  venue: z.string().optional(),
})
export type Reference = z.infer<typeof reference>
export function cited(output: string, prompt: string, refs: Map<string, Reference>) {
  const ids = output.toLowerCase().match(/10\.\d{4,9}\/[-._;()/:a-z0-9]+/gi) ?? []
  const selected = new Set<Reference>()
  for (const raw of ids) {
    const id = raw.replace(/[.;)]+$/, '')
    const source = refs.get(raw) ?? refs.get(id)
    if (source) selected.add(source)
    else if (!prompt.toLowerCase().includes(id)) throw new Error('缺少 DOI 来源')
  }
  return [...selected]
}
export const searchInput = z.object({
  database: z.enum(['Crossref', 'EuropePMC']),
  query: z
    .string()
    .trim()
    .min(2)
    .max(220)
    .describe('英文标题核心词或单个 DOI，不要拼入所有筛选条件'),
  from: z.number().int().min(1800).max(new Date().getFullYear()).describe('起始年，未限定用 1800'),
})
let nextCrossref = 0
// 仅重试只读题录查询。单篇用 DOI 直达，在临时故障时用相同 DOI 的精确过滤查询。
async function readPapers(url: URL, signal: AbortSignal, doi?: string) {
  const crossref = url.hostname === 'api.crossref.org'
  const direct = doi ? new URL('https://api.crossref.org/works/' + encodeURIComponent(doi)) : url
  for (const endpoint of crossref ? [direct, url] : [url]) {
    if (crossref) {
      const wait = Math.max(0, nextCrossref - Date.now())
      nextCrossref = Date.now() + wait + 1200
      if (wait) await delay(wait, undefined, { signal })
    }
    try {
      const res = await fetch(endpoint, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(14000)]),
        redirect: 'error',
        headers: { 'User-Agent': 'ShunhuaResearchLab/1.0' },
      })
      if (res.ok) {
        const data = await res.json()
        if (doi && endpoint === direct) return { message: { items: [data.message] } }
        return data
      }
      await res.body?.cancel()
      if (res.status === 404 && doi) return { message: { items: [] } }
      if (res.status < 500) break
    } catch {
      signal.throwIfAborted()
    }
  }
  throw new Error('检索服务暂不可用')
}
const excerpt = (text: string, size: number) =>
  text.length <= size
    ? text
    : text.slice(0, size * 0.4) + '…（摘要中段省略）…' + text.slice(-size * 0.6)

export async function search(input: z.infer<typeof searchInput>, signal: AbortSignal) {
  const { database, query, from } = input
  const doi = query.replace(/^https?:\/\/doi\.org\//i, '')
  const exact = /^10\.\d{4,9}\/\S+$/i.test(doi)
  const cross = database === 'Crossref'
  const url = new URL(
    cross
      ? 'https://api.crossref.org/works'
      : 'https://www.ebi.ac.uk/europepmc/webservices/rest/search',
  )
  url.search = new URLSearchParams(
    cross
      ? {
          filter: exact ? 'doi:' + doi : 'from-pub-date:' + from + ',has-abstract:true',
          ...(exact ? {} : { 'query.title': query }),
          rows: '12',
          select: 'DOI,title,published,abstract,author,container-title',
        }
      : {
          query:
            (exact ? 'DOI:"' + doi + '"' : '(' + query + ')') +
            ' AND FIRST_PDATE:[' +
            from +
            '-01-01 TO ' +
            new Date().getFullYear() +
            '-12-31]',
          format: 'json',
          resultType: 'core',
          pageSize: '5',
        },
  ).toString()
  const data = await readPapers(url, signal, cross && exact ? doi : undefined)
  type Work = {
    DOI: string
    title: string[]
    published?: { 'date-parts': number[][] }
    author?: { family?: string; name?: string }[]
    'container-title'?: string[]
    abstract?: string
  }
  type Article = {
    doi: string
    title: string
    pubYear: string
    authorString?: string
    journalTitle?: string
    abstractText?: string
  }
  const rows: {
    doi: string
    title?: string
    year: string
    venue?: string
    authors?: string
    abstract?: string
  }[] = cross
    ? data.message.items.map((w: Work) => ({
        doi: w.DOI,
        title: clean(w.title?.[0]),
        year: String(w.published?.['date-parts']?.[0]?.[0] ?? ''),
        venue: clean(w['container-title']?.[0]),
        authors: w.author
          ?.slice(0, 5)
          .map((a) => a.family || a.name)
          .join(', '),
        abstract: clean(w.abstract),
      }))
    : (data.hitCount === 0 ? [] : data.resultList.result).map((w: Article) => ({
        doi: w.doi,
        title: clean(w.title),
        year: w.pubYear,
        venue: clean(w.journalTitle),
        authors: w.authorString,
        abstract: clean(w.abstractText),
      }))
  return rows.flatMap((row) => {
    const r = reference.safeParse({ ...row, authors: (row.authors ?? '').slice(0, 400) })
    if (!r.success || (exact && r.data.doi.toLowerCase() !== doi.toLowerCase())) return []
    return [
      {
        ...r.data,
        abstract: row.abstract ? excerpt(row.abstract, 12000) : '仅题录',
      },
    ]
  })
}

type Paper = Awaited<ReturnType<typeof search>>[number]

// 保留完整候选摘要供交付。专题搜索只把初筛所需片段交给模型，避免重复输入大段摘要。
export function literature(
  deadline: number,
  signal: AbortSignal,
  refs: Map<string, Reference>,
  progress: (s: string) => void,
) {
  const candidates: Paper[] = []
  const positions = new Map<string, number>()
  const queried = new Set<string>()
  const unavailable = new Set<string>()
  // 用本次剩余时间的一半做外部检索，给分析、交付和后续复核留出时间。
  let until: number | undefined
  const finish = '请用已有材料交付或说明缺口，不要重复搜索。'
  async function find(input: z.infer<typeof searchInput>) {
    signal.throwIfAborted()
    const { database, from } = input
    const query = input.query
      .replace(/^https?:\/\/doi\.org\//i, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
    const exact = /^10\.\d{4,9}\/\S+$/i.test(query)
    const terms = !exact && database === 'Crossref' ? query.split(' ').sort().join(' ') : query
    const key = [database, exact ? '' : from, terms].join('|')
    if (queried.has(key)) return '相同检索已提交。' + finish
    if (unavailable.has(database)) return database + ' 暂不可用。' + finish
    until ??= Math.floor((Date.now() + deadline) / 2)
    const remaining = until - Date.now()
    if (remaining <= 0) return '外部检索时间已用完。' + finish
    queried.add(key)
    progress('检索 ' + database)
    let rows: Paper[]
    try {
      rows = await search(input, AbortSignal.any([signal, AbortSignal.timeout(remaining)]))
    } catch {
      signal.throwIfAborted()
      unavailable.add(database)
      progress(database + ' 暂不可用')
      return database + ' 暂不可用，不能据此推断没有研究。' + finish
    }
    if (!rows.length) {
      progress(database + ' 未找到可用题录')
      return database + ' 本次未找到可核实的 DOI。可根据具体缺口调整关键词，避免反复扩展范围。'
    }
    const results = []
    for (const row of rows) {
      const doi = row.doi.toLowerCase()
      let index = positions.get(doi)
      if (!index) {
        index = candidates.push(row)
        positions.set(doi, index)
      } else if (candidates[index - 1].abstract === '仅题录' && row.abstract !== '仅题录') {
        candidates[index - 1] = row
      } else if (!exact) continue
      const { abstract, ...ref } = row
      refs.set(doi, ref)
      results.push({ index, ...ref, abstract: exact ? abstract : excerpt(abstract, 700) })
    }
    progress(database + ' 找到 ' + rows.length + ' 项，' + results.length + ' 项可供核对')
    if (!results.length) return '结果与已有文献重复。' + finish
    return {
      results,
      note: exact
        ? '按实际题录和可用摘要核实。未披露的细节标明未报告。'
        : '已收集 ' +
          candidates.length +
          ' 项候选。按任务所需选取充分且相关的证据，优先立即调用 deliverPapers 交付原始材料。无需凑数或获取摘要未披露的细节。',
    }
  }
  return { find, candidates }
}

export function stats(x: number[], y?: number[]) {
  const low = min(x),
    high = max(x)
  const n = low === high ? 1 : Math.min(8, Math.ceil(Math.sqrt(x.length)))
  const bins = Array<number>(n).fill(0)
  const step = (high - low) / n
  for (const v of x) bins[step ? Math.min(Math.floor((v - low) / step), n - 1) : 0]++
  const chart = bins
    .map((count, i) => {
      const a = low + step * i,
        b = low + step * (i + 1)
      return (
        '[' +
        Number(a.toPrecision(6)) +
        ', ' +
        Number(b.toPrecision(6)) +
        (i === n - 1 ? ']' : ')') +
        ' ' +
        '█'.repeat(Math.round((24 * count) / max(bins))) +
        ' ' +
        count
      )
    })
    .join('\n')
  const paired = y && x.length === y.length
  const differences = paired ? y.map((value, i) => value - x[i]) : undefined
  return {
    n: x.length,
    min: low,
    max: high,
    mean: mean(x),
    median: median(x),
    sampleSD: sampleStandardDeviation(x),
    y: paired
      ? {
          min: min(y),
          max: max(y),
          mean: mean(y),
          median: median(y),
          sampleSD: sampleStandardDeviation(y),
        }
      : undefined,
    pearson: paired && low !== high && min(y) !== max(y) ? sampleCorrelation(x, y) : undefined,
    difference: differences && {
      mean: mean(differences),
      sampleSD: sampleStandardDeviation(differences),
      positive: differences.filter((v) => v > 0).length,
      negative: differences.filter((v) => v < 0).length,
      zero: differences.filter((v) => v === 0).length,
    },
    // 复核时直接使用原数列的离差平方和、离差乘积和，避免从舍入后的标准差反推。
    centered: paired
      ? {
          xx: sampleCovariance(x, x) * (x.length - 1),
          yy: sampleCovariance(y, y) * (y.length - 1),
          xy: sampleCovariance(x, y) * (x.length - 1),
        }
      : undefined,
    chart,
  }
}
