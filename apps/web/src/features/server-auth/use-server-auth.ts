import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { AgentPreview, ManagedAgent } from '@shunhua/contracts'
import { api } from '@/lib/api'
import {
  emptyFactor,
  ready,
  suggestedChoices,
  upstream,
  type Choice,
  type Draft,
  type Method,
} from './model'

export function useServerAuth(path: string, url: string, agent?: ManagedAgent) {
  const [draft, setDraft] = useState<Draft>({})
  const request = {
    gcTime: 0,
    mutationFn: (body: object) => api<AgentPreview>(path + '/preview', 'POST', body),
  }
  const initial = useMutation(request)
  const extension = useMutation(request)
  const validation = useMutation(request)
  const pending = initial.isPending || extension.isPending || validation.isPending
  const result = validation.data ?? extension.data ?? initial.data
  const selected =
    result && result.selectedIndex !== null ? result.interfaces[result.selectedIndex] : null
  const rpc = selected ? new URL(selected.url).href : undefined
  const changed =
    !!agent?.credentialUrl &&
    (agent.cardUrl !== url.trim() ||
      (!!result &&
        (agent.credentialUrl !== rpc ||
          ((!!agent.extendedUrl || agent.businessAuthenticated) &&
            agent.extendedUrl !== result.extendedUrl))))
  const saved = !!agent?.credentialUrl && !changed
  const choices = suggestedChoices(result)

  function defaultChoice(): Choice {
    if (changed) return { id: '', factors: [] }
    if (saved) return { id: 'keep', factors: [] }
    if (result && !result.anonymous) return choices[0] ?? { id: '', factors: [] }
    return { id: 'anonymous', factors: [] }
  }

  const business =
    draft.business?.id === 'keep' && !saved ? defaultChoice() : (draft.business ?? defaultChoice())
  const { id, factors } = business
  const { card } = draft
  const keep = id === 'keep'
  const cardReady = !card || ready(card === 'reuse' ? factors : card)
  const businessReady = keep || (id === 'anonymous' ? !!result?.anonymous : ready(factors))
  const needsExtension =
    !!result?.extendedUrl && !result.extended && (!!factors.length || !!draft.extension)
  const canExtend = ready(draft.extension ?? factors)
  const canVerify =
    !!result && !result.reason && !pending && cardReady && businessReady && !needsExtension
  const config = { ...draft, business }
  function credentials() {
    return upstream(
      config,
      url,
      rpc,
      result?.extended ? (result.extendedUrl ?? undefined) : undefined,
    )
  }

  function reset() {
    setDraft({})
    initial.reset()
    extension.reset()
    validation.reset()
  }

  function read() {
    validation.reset()
    extension.reset()
    initial.mutate({ cardUrl: url.trim(), upstream: upstream(config, url) })
  }

  function extend() {
    validation.reset()
    const access =
      draft.extension && card !== 'reuse'
        ? { ...config, business: { id: 'anonymous', factors: [] } }
        : config
    extension.mutate({
      cardUrl: url.trim(),
      upstream: upstream(access, url, rpc, result?.extendedUrl ?? undefined),
    })
  }

  function verify() {
    validation.mutate({
      cardUrl: url.trim(),
      upstream: credentials(),
      revision: result?.revision,
      verify: true,
    })
  }

  function change(next: Draft) {
    validation.reset()
    if (
      next.card !== card ||
      (next.card === 'reuse' && next.business !== business) ||
      (keep && agent?.cardAuthenticated) ||
      (next.business?.id === 'keep' && agent?.cardAuthenticated)
    ) {
      initial.reset()
      extension.reset()
    } else if (next.extension !== draft.extension || !next.extension) {
      extension.reset()
      if (initial.data?.extended || (next.business?.id === 'keep' && agent?.extendedUrl))
        initial.reset()
    }
    setDraft(
      next.business === business && !draft.business ? { ...next, business: undefined } : next,
    )
  }

  function choose(value: string) {
    const selected = choices.find((c) => c.id === value)
    const factors =
      value === 'keep' || value === 'anonymous'
        ? []
        : (selected?.factors ?? [emptyFactor(value as Method)])
    change({
      business: { id: value, factors },
      ...(value !== 'keep' && {
        card: draft.card === 'reuse' ? undefined : draft.card,
        extension: draft.extension,
      }),
    })
  }

  return {
    initial,
    extension,
    validation,
    pending,
    result,
    selected,
    rpc,
    changed,
    saved,
    choices,
    config,
    keep,
    cardReady,
    needsExtension,
    canExtend,
    canVerify,
    canConfirm: canVerify && !validation.isError,
    reset,
    read,
    extend,
    verify,
    choose,
    change,
    credentials,
  }
}
