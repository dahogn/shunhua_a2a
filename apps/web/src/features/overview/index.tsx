import { docsUrl, locale, useT } from '@/i18n'
import { useState } from 'react'
import { ArrowRight, ArrowUpRight, Menu, X } from 'lucide-react'
import { Brand, BrushStroke } from '@/components/brand'
import { LanguageSwitch } from '@/components/language-switch'
import { Skeleton } from '@/components/ui/skeleton'
import type { RegistrationPolicy } from '../registration'
import { Illustration } from './illustration'
import { GatewayFlow } from './gateway-flow'
import { Explore, Footer } from './explore'
import './overview.css'

const links = [
  ['工作原理', '#gateway'],
  ['核心功能', '#features'],
  ['开发者接入', '#start'],
  ['应用案例', '#research'],
  ['文档中心', '/docs/'],
] as const

function Navigation({ signedIn, canRegister }: { signedIn?: boolean; canRegister: boolean }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  return (
    <header
      className="sh-nav"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setOpen(false)
          document.getElementById('sh-menu')?.focus()
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
    >
      <Brand />
      <div className="sh-account">
        <LanguageSwitch />
        {signedIn === undefined ? (
          <span
            aria-busy="true"
            aria-hidden="true"
            className="[--background:white] [--foreground:#101010]"
          >
            <Skeleton className="h-9 w-32 rounded-full max-sm:w-16" />
          </span>
        ) : (
          <a className="sh-pill sh-enter" href={signedIn ? '/workspace' : '/login'}>
            {signedIn ? t('进入工作空间') : t('登录')}
          </a>
        )}
        {signedIn === false && canRegister && (
          <a className="sh-pill sh-outline" href="/register">
            {t('注册')}
          </a>
        )}
        <button
          id="sh-menu"
          aria-label={t('导航菜单')}
          aria-expanded={open}
          aria-controls="sh-links"
          onClick={() => setOpen(!open)}
        >
          {open ? <X size={21} /> : <Menu size={21} />}
        </button>
      </div>
      <nav id="sh-links" aria-label={t('官网导航')} data-open={open}>
        {links.map(([label, href]) => (
          <a key={label} href={href === '/docs/' ? docsUrl() : href} onClick={() => setOpen(false)}>
            {t(label)}
            {href.startsWith('/') && <ArrowUpRight size={14} />}
          </a>
        ))}
      </nav>
    </header>
  )
}

export function Overview({
  signedIn,
  policy,
}: {
  signedIn?: boolean
  policy?: RegistrationPolicy
}) {
  const t = useT()
  const canRegister = policy?.mode === 'OPEN'
  const start = signedIn ? '/workspace' : canRegister ? '/register' : '/login'
  return (
    <div id="overview" className="sh-overview">
      <Navigation signedIn={signedIn} canRegister={canRegister} />
      <main>
        <section className="sh-hero">
          <Illustration />
          <h1>
            {locale() === 'en' ? (
              <>
                A2A Agent <br />
              </>
            ) : (
              <>
                A2A <br />
                {t('智能体')}
              </>
            )}
            <span>
              {t('社区')}
              <BrushStroke />
            </span>
          </h1>
          <p>
            {t('在企业内发现、试用和分享智能体。')}
            <br />
            {t('通过空间网关，查看每次协作。')}
          </p>
          <div className="sh-actions">
            <a className="sh-pill" href={start}>
              {signedIn ? t('打开工作空间') : canRegister ? t('注册并开始') : t('登录工作空间')}
              <ArrowRight size={17} />
            </a>
            <a className="sh-pill sh-outline" href="#research">
              {t('看协作回放')}
            </a>
          </div>
          {signedIn === false && policy?.mode === 'INVITE' && (
            <p className="sh-policy">{t('首次加入请打开管理员发来的邀请邮件。')}</p>
          )}
        </section>
        <GatewayFlow />
        <Explore start={start} />
      </main>
      <Footer />
    </div>
  )
}
