import { BadRequestException, ConflictException } from '@nestjs/common'
import { createHash } from 'node:crypto'
import {
  cardAddress,
  CardError,
  containsCredential,
  connect,
  checkGrpc,
  legacyVersion,
  fetchCard,
  fetchExtendedCard,
  previewCard,
  service,
  supportsExtended,
  type Card,
} from '@shunhua/a2a'
import {
  agentSource,
  diagnostics,
  incompatibleInterfaces,
  interfaceVersions,
  serverRegistration,
  type ServerRegistration,
  type UpstreamFactor,
} from '@shunhua/contracts'
import type { Prisma } from './generated/prisma/client.js'
import { classify, GatewayError } from './diagnostics.js'
import { english } from './language.js'
import {
  authorize,
  configuration,
  readAccess,
  satisfied,
  sealAccess,
  validateFactors,
  confidentialValues,
  rejected,
  authScope,
  recipient,
  type Access,
} from './upstream-auth.js'

type Saved = {
  card: Prisma.JsonValue
  cardUrl: string | null
  upstreamCipher: string | null
  cardAuthenticated: boolean
  extendedUrl: string | null
}

export function rpcUrl(card: Prisma.JsonValue | Card) {
  return cardAddress(service(card as Card).url).href
}

export function savedAccess(id: string, current: Saved) {
  if (!current.upstreamCipher) return
  return readAccess(id, rpcUrl(current.card), current)
}

async function protectedRead<T>(
  factors: UpstreamFactor[],
  scope: string | undefined,
  secrets: string[],
  read: (auth: Awaited<ReturnType<typeof authorize>>) => Promise<T>,
) {
  const auth = await authorize(factors, scope)
  if (auth?.secrets) secrets.push(...auth.secrets)
  try {
    const result = await read(auth)
    if (containsCredential(JSON.stringify(result), { secrets }))
      throw new CardError('上游卡片包含凭证，请检查配置')
    return result
  } catch (e) {
    if (scope && classify(e) === 'AUTH') rejected(scope, factors, auth)
    throw e
  }
}

export class ExtendedRouteChanged extends ConflictException {
  constructor(readonly route: string) {
    super('请重新核准扩展卡片地址并预览')
  }
}

export async function loadCard(cardUrl: string, access?: Access, scope?: string) {
  if (access?.cardUrl && access.cardUrl !== cardUrl)
    throw new ConflictException('初始卡片地址已变更，请重新核准')
  const factors = access?.factors ?? []
  const cardFactors = access?.cardUrl ? (access.cardFactors ?? factors) : []
  const secrets = confidentialValues([
    ...factors,
    ...cardFactors,
    ...(access?.extendedFactors ?? []),
  ])
  if (containsCredential(cardUrl, { secrets })) throw new CardError('卡片地址不能包含凭证')
  validateFactors(cardFactors, cardUrl)
  const initial = await protectedRead(cardFactors, scope && scope + ':card', secrets, (auth) =>
    fetchCard(cardUrl, auth),
  )
  const first = previewCard(initial.card)
  const extendedUrl = !first.reason && supportsExtended(initial.card) ? rpcUrl(initial.card) : null
  const extended = !!extendedUrl && extendedUrl === access?.extendedUrl
  const extendedRoute = extended ? recipient(initial.card) : undefined
  if (extended && access?.extendedRoute && access.extendedRoute !== extendedRoute)
    throw new ExtendedRouteChanged(extendedRoute!)
  // 扩展卡片是当前授权的完整快照。只请求一次，不递归跟随新的接口。
  const extFactors = access?.extendedFactors ?? factors
  if (extended)
    validateFactors(extFactors, extendedUrl, service(initial.card).protocolBinding === 'GRPC')
  const result = extended
    ? await protectedRead(extFactors, scope && scope + ':extended', secrets, (auth) =>
        fetchExtendedCard(initial.card, extendedUrl, auth),
      )
    : initial
  if (extended && containsCredential(JSON.stringify(initial.card), { secrets }))
    throw new CardError('扩展卡片包含凭证')
  const view = extended ? previewCard(result.card) : first
  if (view.selectedIndex !== null) cardAddress(view.interfaces[view.selectedIndex].url)
  const preview = { ...view, extendedUrl, extended }
  const revision = createHash('sha256')
    .update(JSON.stringify([cardUrl, !!access?.cardUrl, first, preview]))
    .digest('hex')
  const restrictedSkills = view.card.skills
    .filter((s) => !satisfied(view, factors, s))
    .map((s) => s.id)
  return { card: result.card, extendedRoute, preview: { ...preview, revision, restrictedSkills } }
}

function parseSource(body: unknown, creating: boolean): ServerRegistration {
  const input = (creating ? serverRegistration : agentSource).safeParse(body)
  if (!input.success)
    throw new BadRequestException(
      input.error.issues.some((issue) => issue.path[0] === 'upstream')
        ? '请检查上游认证参数和接收地址，不能使用平台密钥'
        : '请填写 Agent Card 地址',
    )
  return input.data
}

export function previewSource(body: unknown, id?: string, current?: Saved) {
  return readSource(parseSource(body, false), id, current)
}

async function readSource(input: ServerRegistration, id?: string, current?: Saved) {
  try {
    const { upstream, revision } = input
    const cardUrl = cardAddress(input.cardUrl).href
    const access = !upstream && current && id ? savedAccess(id, current) : configuration(upstream)
    const scope =
      !upstream && current?.upstreamCipher && id ? authScope(id, current.upstreamCipher) : undefined
    const result = await loadCard(cardUrl, access, scope)
    if (revision && revision !== result.preview.revision)
      throw new ConflictException('上游卡片已变化，请重新预览')
    if (input.verify) {
      validateAccess(result, access)
      const url = cardAddress(rpcUrl(result.card))
      const endpoint = service(result.card)
      const auth = await authorize(access?.factors ?? [], scope)
      if (endpoint.protocolBinding === 'GRPC') await checkGrpc(url, auth)
      else {
        const response = await connect(url, AbortSignal.timeout(8000), {
          probe: true,
          legacy: legacyVersion(endpoint.protocolVersion),
          auth,
        })
        response.destroy()
        if (!response.statusCode || (response.statusCode >= 500 && response.statusCode !== 501))
          throw new GatewayError('HTTP')
      }
    }
    return { ...result, preview: { ...result.preview, verified: !!input.verify }, cardUrl, access }
  } catch (err) {
    if (err instanceof CardError)
      throw new BadRequestException(err.cause ? diagnostics[classify(err)] : err.message)
    if (
      err instanceof GatewayError ||
      (input.verify && !(err instanceof BadRequestException || err instanceof ConflictException))
    )
      throw new BadRequestException(diagnostics[classify(err)])
    throw err
  }
}

function validateAccess({ card, preview }: Awaited<ReturnType<typeof loadCard>>, access?: Access) {
  if (preview.selectedIndex === null) {
    const offered = interfaceVersions.parse(preview.interfaces)
    throw new BadRequestException({
      code: 'UNSUPPORTED_INTERFACES',
      offered,
      message: incompatibleInterfaces(offered, english()),
    })
  }
  if (preview.reason) throw new BadRequestException(preview.reason)
  if (!satisfied(preview, access?.factors ?? []))
    throw new BadRequestException('凭证与卡片声明的认证要求不匹配')
  if (
    (access?.extendedUrl || access?.factors.length) &&
    (access.extendedUrl ?? null) !== preview.extendedUrl
  )
    throw new ConflictException('请重新核准扩展卡片地址并预览')
  const url = rpcUrl(card)
  if (
    access &&
    (access.url !== url || (access.businessRoute && access.businessRoute !== recipient(card)))
  )
    throw new ConflictException('上游接口地址与授权地址不符，请重新预览')
  try {
    validateFactors(access?.factors ?? [], url, service(card).protocolBinding === 'GRPC')
  } catch (error) {
    if (error instanceof CardError) throw new BadRequestException(error.message)
    throw error
  }
  return url
}

export function publication(card: Card, restrictedSkills: string[]) {
  const restricted = new Set(restrictedSkills)
  return {
    restrictedSkills,
    search: [
      card.name,
      card.description,
      ...card.skills
        .filter((s) => !restricted.has(s.id))
        .flatMap((s) => [s.id, s.name, s.description, ...s.tags]),
    ].join('\n'),
  }
}

export async function source(body: unknown, id: string, current?: Saved) {
  const input = parseSource(body, !current)
  const result = await readSource(input, id, current)
  const { card, preview, cardUrl, access } = result
  const url = validateAccess(result, access)
  const scope = {
    cardUrl,
    cardAuthenticated: !!access?.cardUrl,
    extendedUrl: preview.extended ? preview.extendedUrl : null,
  }
  return {
    ...scope,
    ...(!current && { client: input.client ?? false }),
    upstreamCipher:
      access && (access.factors.length || access.cardUrl || access.extendedUrl)
        ? sealAccess(id, url, scope, {
            ...access,
            businessRoute: recipient(card),
            extendedRoute: result.extendedRoute,
          })
        : null,
    ...publication(card, preview.restrictedSkills),
    name: card.name,
    description: card.description,
    card: card as Prisma.InputJsonObject,
    syncedAt: new Date(),
  }
}
