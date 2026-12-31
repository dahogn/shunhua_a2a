import 'reflect-metadata'
import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { toNodeHandler } from 'better-auth/node'
import { json, type Express } from 'express'
import { rpcBodyLimit } from '@shunhua/contracts'
import { Auth, origins } from './auth.js'
import { SessionController, UsersController } from './users.controller.js'
import { DepartureController } from './departure.controller.js'
import { IdentityController, RegistrationController } from './identity.controller.js'
import { registration } from './identity.js'
import { SpacesController } from './spaces.controller.js'
import { Database } from './database.js'
import { HealthController } from './health.controller.js'
import { AgentsController } from './agents.controller.js'
import { AccessController } from './access.controller.js'
import { InvocationsController } from './invocations.controller.js'
import { CanvasController } from './canvas.controller.js'

import { gateway, GrpcGateway } from './gateway.js'
import { PlaygroundController } from './playground.controller.js'
import { PlaygroundRecovery } from './playground-recovery.js'
import { BodyRetention } from './retention.js'
import { Tunnels } from './tunnels.js'
import { ConnectorController } from './connector.controller.js'
import { CredentialsController } from './credentials.js'
import { ServiceChecks } from './service-health.js'
import { LocalizedExceptions, requestLanguage } from './language.js'
@Module({
  controllers: [
    PlaygroundController,
    CredentialsController,
    ConnectorController,
    HealthController,
    SessionController,
    UsersController,
    IdentityController,
    RegistrationController,
    DepartureController,
    SpacesController,
    AgentsController,
    AccessController,
    InvocationsController,
    CanvasController,
  ],
  providers: [
    Database,
    Tunnels,
    Auth,
    ServiceChecks,
    GrpcGateway,
    PlaygroundRecovery,
    BodyRetention,
  ],
})
class AppModule {}

// 已绑定的本地上游由开发服务器与 Compose 共用。容器内直接用服务 DNS。
const upstreams = new URL('../.env.keys/agents.env', import.meta.url)
if (existsSync(upstreams)) {
  const config = parseEnv(readFileSync(upstreams, 'utf8'))
  for (const name of [
    'TRUSTED_AGENT_CARD_URLS',
    'TRUSTED_AGENT_RPC_URLS',
    'TRUSTED_OAUTH_TOKEN_URLS',
  ])
    process.env[name] ||= config[name] ?? ''
  process.env.TRUSTED_AGENT_LOOPBACK_HOSTS ??= config.TRUSTED_AGENT_LOOPBACK_HOSTS ?? ''
}
const app = await NestFactory.create(AppModule)
app.useGlobalFilters(new LocalizedExceptions(app.getHttpAdapter()))
app.get(Tunnels).listen(app.getHttpServer())
const server: Express = app.getHttpAdapter().getInstance()
server.use('/spaces', gateway(app.get(Database)))
server.use('/api', requestLanguage, (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (
    req.method !== 'GET' &&
    (req.get('X-Shunhua') !== 'web' ||
      (req.headers.origin && !origins.includes(req.headers.origin)))
  ) {
    res.sendStatus(403)
    return
  }
  next()
})
const registryBody = json({ limit: '512kb' })
server.post(
  [
    '/api/spaces/:spaceId/registry',
    '/api/spaces/:spaceId/registry/preview',
    '/api/spaces/:spaceId/registry/:id/preview',
    '/api/spaces/:spaceId/registry/:id/sync',
  ],
  registryBody,
)
server.put('/api/spaces/:spaceId/registry/:id/server', registryBody)
server.post(
  ['/api/spaces/:spaceId/connectors', '/api/spaces/:spaceId/connectors/:id/tickets'],
  json({ limit: '520kb' }),
)
server.post('/api/spaces/:spaceId/agents/:targetId/playground', json({ limit: rpcBodyLimit }))
const auth = app.get(Auth)
const standard = toNodeHandler(auth.provider)
const verified = toNodeHandler(auth.verified)
server.post(['/api/auth/sign-up/email', '/api/auth/sign-in/email'], async (req, res) => {
  const policy = await registration(app.get(Database))
  return (policy.requireVerified ? verified : standard)(req, res)
})
server.post(
  [
    '/api/auth/request-password-reset',
    '/api/auth/reset-password',
    '/api/auth/send-verification-email',
    '/api/auth/sign-out',
    '/api/auth/update-user',
    '/api/auth/change-password',
  ],
  standard,
)
app.setGlobalPrefix('api')
app.enableShutdownHooks()
await app.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '127.0.0.1')
