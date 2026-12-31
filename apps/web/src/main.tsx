import { StrictMode, Suspense, useLayoutEffect } from 'react'
import { languageReady, locale, translate, useT } from '@/i18n'
import { AuthLoading, WorkspaceLoading } from '@/features/page-loading'
import { ListLoading } from '@/components/loading'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { api, client } from '@/lib/api'
import { Overview } from '@/features/overview'
import { useRegistration } from '@/features/registration'
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Navigate,
  Outlet,
  RouterProvider,
  useLocation,
} from '@tanstack/react-router'
import { ThemeProvider } from '@/context/theme-provider'
import '@/styles/index.css'

const AuthPage = lazyRouteComponent(() => import('@/features/auth'), 'AuthPage')

function PublicPage({ auth }: { auth?: 'login' | 'register' }) {
  const hash = useLocation({ select: (url) => url.hash })
  const session = useQuery({
    queryKey: ['session'],
    queryFn: () => api<{ signedIn: boolean }>('session'),
  })
  const registration = useRegistration()
  if (!auth)
    return (
      <Overview
        signedIn={session.isPending ? undefined : !!session.data?.signedIn}
        policy={registration.isError ? undefined : registration.data}
      />
    )
  if (session.data?.signedIn && !/^#(verify|change|reset)=/.test(location.hash))
    return <Navigate to="/workspace" replace />
  if (auth === 'register' && registration.isPending) return <AuthLoading />
  return (
    <Suspense fallback={<AuthLoading />}>
      <AuthPage key={auth + hash} register={auth === 'register'} policy={registration.data} />
    </Suspense>
  )
}

function DocumentLanguage() {
  const t = useT()
  useLayoutEffect(() => {
    document.documentElement.lang = locale()
    document.title = t('Shunhua · A2A 智能体社区')
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute(
        'content',
        t(
          'Shunhua 是面向企业私有部署的 A2A 智能体社区。在团队空间发现、试用和分享智能体，通过网关复用服务，观察真实协作。',
        ),
      )
  }, [t])
  return <Outlet />
}

// 路由与首选语言并行加载，译文就绪后才显示对应页面。
const root = createRootRoute({ loader: () => languageReady, component: DocumentLanguage })
const index = createRoute({ getParentRoute: () => root, path: '/', component: PublicPage })
const authRoute = (auth: 'login' | 'register') =>
  createRoute({
    getParentRoute: () => root,
    path: `/${auth}`,
    loader: () => {
      void AuthPage.preload?.()
    },
    component: () => <PublicPage auth={auth} />,
  })
const workspace = createRoute({
  getParentRoute: () => root,
  path: '/workspace',
  pendingComponent: WorkspaceLoading,
  component: lazyRouteComponent(() => import('@/features/home'), 'WorkspacePage'),
})
const status = createRoute({
  getParentRoute: () => root,
  path: '/status',
  pendingComponent: () => (
    <main className="mx-auto max-w-2xl px-5 pt-48 sm:pt-56">
      <ListLoading label={translate('正在加载服务状态…')} />
    </main>
  ),
  component: lazyRouteComponent(() => import('@/features/status'), 'ServiceStatus'),
})
const router = createRouter({
  defaultPendingMs: 80,
  defaultPendingMinMs: 0,
  routeTree: root.addChildren([
    index,
    authRoute('login'),
    authRoute('register'),
    workspace,
    status,
  ]),
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
)
