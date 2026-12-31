import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export type RegistrationPolicy = {
  mode: 'OPEN' | 'INVITE' | 'CLOSED'
  domains: string[]
  requireVerified: boolean
  mail: boolean
}
export const useRegistration = () =>
  useQuery({
    queryKey: ['registration'],
    queryFn: () => api<RegistrationPolicy>('registration'),
  })
