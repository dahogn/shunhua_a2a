import { docsUrl, useT } from '@/i18n'
import { useRef } from 'react'
import {
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FileText,
  FlaskConical,
  Pause,
  PenLine,
  Play,
  RotateCcw,
  Search,
  ScanEye,
  UserRound,
  X,
} from 'lucide-react'
import { question, roles, sources, steps, type Role } from './replay'
import { useDemoPlayback } from './use-demo-playback'
import './research.css'

const people = [
  { role: 'user', Icon: UserRound, color: '#25252a', x: 110, y: 125, mx: 85, my: 45 },
  { role: 'report', Icon: PenLine, color: '#196afc', x: 350, y: 125, mx: 255, my: 45 },
  { role: 'reader', Icon: BookOpen, color: '#8057ef', x: 610, y: 57, mx: 85, my: 148 },
  { role: 'search', Icon: Search, color: '#009e80', x: 875, y: 57, mx: 85, my: 252 },
  { role: 'review', Icon: ScanEye, color: '#fb7229', x: 695, y: 201, mx: 255, my: 202 },
] as const

// 每位助手首次收到的委托构成这个案例中的四条连线。
const requests = steps.filter(
  (step, i) => step.to !== 'user' && steps.findIndex((s) => s.to === step.to) === i,
)

function Wires({ mobile, index }: { mobile: boolean; index: number }) {
  const event = steps[index]
  return (
    <svg
      className={mobile ? 'sh-small' : 'sh-large'}
      viewBox={mobile ? '0 0 350 300' : '0 0 1000 250'}
      fill="none"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {requests.map(({ from, to }) => {
        const a = people.find((person) => person.role === from)!
        const b = people.find((person) => person.role === to)!
        const path = mobile
          ? `M${a.mx} ${a.my} C${a.mx} ${(a.my + b.my) / 2} ${b.mx} ${(a.my + b.my) / 2} ${b.mx} ${b.my}`
          : `M${a.x} ${a.y} C${(a.x + b.x) / 2} ${a.y} ${(a.x + b.x) / 2} ${b.y} ${b.x} ${b.y}`
        const reverse = event.from === to && event.to === from
        const active = reverse || (event.from === from && event.to === to)
        return (
          <g key={to}>
            <path
              d={path}
              vectorEffect="non-scaling-stroke"
              stroke={active ? '#1663f4' : '#fff'}
              strokeWidth={active ? 2.5 : 2}
            />
            {active && (
              <g
                key={index}
                className="sh-packet"
                style={{
                  offsetPath: 'path("' + path + '")',
                  offsetDistance: from === 'user' ? '42%' : '50%',
                  animationDirection: reverse ? 'reverse' : 'normal',
                }}
              >
                <circle r={13} fill="#1663f4" opacity={0.2} />
                <circle r={6} fill="#1663f4" stroke="white" strokeWidth="2" />
              </g>
            )}
          </g>
        )
      })}
    </svg>
  )
}

function Graph({ index, seek }: { index: number; seek: (next: number) => void }) {
  const t = useT()
  const step = steps[index]
  function inspect(role: Role) {
    for (let offset = 1; offset <= steps.length; offset++) {
      const next = (index + offset) % steps.length
      if (steps[next].from === role || steps[next].to === role) return seek(next)
    }
  }
  return (
    <div className="sh-graph">
      <Wires index={index} mobile={false} />
      <Wires index={index} mobile />
      {people.map(({ role, Icon, color, x, y, mx, my }) => (
        <button
          key={role}
          className="sh-agent"
          title={t('查看下一条相关通信')}
          data-current={step.to === role}
          onClick={() => inspect(role)}
          style={
            {
              '--x': x / 10 + '%',
              '--y': y / 2.5 + '%',
              '--mx': mx / 3.5 + '%',
              '--my': my / 3 + '%',
            } as React.CSSProperties
          }
        >
          <span style={{ background: color }}>
            <Icon size={21} />
          </span>
          {t(roles[role])}
        </button>
      ))}
    </div>
  )
}

function Report({ pause }: { pause: () => void }) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  return (
    <>
      <button
        className="sh-result"
        onClick={() => {
          pause()
          ref.current?.showModal()
        }}
      >
        <FileText size={16} />
        {t(' 查看报告')}
      </button>
      <dialog ref={ref} className="sh-report" aria-labelledby="report-title">
        <button onClick={() => ref.current?.close()} aria-label={t('关闭报告')}>
          <X size={20} />
        </button>
        <p>{t('Research Lab · 报告摘要')}</p>
        <h3 id="report-title">{t(question)}</h3>
        <p>{t(steps.at(-1)!.detail)}</p>
        <h4>{t('同行评审意见')}</h4>
        <p>{t(steps.at(-2)!.detail)}</p>
        <h4>{t('核心文献')}</h4>
        {sources.map(({ title, paper, doi }) => (
          <a key={doi} target="_blank" rel="noopener noreferrer" href={'https://doi.org/' + doi}>
            {paper} <ArrowUpRight size={14} />
            <small>
              {t(title)} · {doi}
            </small>
          </a>
        ))}
      </dialog>
    </>
  )
}

export function Research() {
  const t = useT()
  const { frame, index, playing, seek, toggle } = useDemoPlayback(steps.length)
  const current = steps[index]
  const last = steps.length - 1
  const ended = index === last
  const Toggle = playing ? Pause : ended ? RotateCcw : Play
  return (
    <section id="research" aria-label={t('Research Lab 调用回放')} ref={frame}>
      <div className="sh-player" data-playing={playing}>
        <div className="sh-stage">
          <div className="sh-lab">
            <FlaskConical size={19} />
            Research Lab <span>{t('调用回放')}</span>
            <Report pause={() => seek(index)} />
          </div>
          <h2>{t('从网关记录查看多级调用')}</h2>
          <p>{t('示例程序负责分配任务，连线展示四个服务通过网关收发的消息。')}</p>
          <Graph index={index} seek={seek} />
        </div>
        <div className="sh-playback">
          <div className="sh-narrative" aria-live={playing ? 'off' : 'polite'} aria-atomic="true">
            <h3>
              {t(current.title)}{' '}
              <span>
                {t(roles[current.from])} → {t(roles[current.to])}
              </span>
            </h3>
            <p>{t(current.detail)}</p>
          </div>
          <div className="sh-controls">
            <button aria-label={t('上一步')} disabled={index === 0} onClick={() => seek(index - 1)}>
              <ChevronLeft size={19} />
            </button>
            <button
              className="sh-play"
              onClick={toggle}
              aria-label={playing ? t('暂停回放') : ended ? t('重新播放') : t('播放回放')}
            >
              <Toggle size={17} fill={Toggle === RotateCcw ? 'none' : 'currentColor'} />
            </button>
            <button aria-label={t('下一步')} disabled={ended} onClick={() => seek(index + 1)}>
              <ChevronRight size={19} />
            </button>
            <div className="sh-progress">
              {steps.map(({ at, title }, i) => (
                <button
                  key={at}
                  data-complete={i <= index}
                  onClick={() => seek(i)}
                  aria-label={t(title)}
                  title={t(title)}
                  aria-current={index === i ? 'step' : undefined}
                />
              ))}
            </div>
            <span>
              {index + 1} / {steps.length}
            </span>
          </div>
        </div>
      </div>
      <p className="sh-credit">
        {t('真实调用摘要 · 已脱敏')}
        <span>{t('第 {{at}} 秒，共 {{total}} 秒', { at: current.at, total: steps[last].at })}</span>
        <a href={docsUrl('examples/research-lab/')}>
          {t('查看案例 ')}
          <ArrowUpRight size={15} />
        </a>
      </p>
    </section>
  )
}
