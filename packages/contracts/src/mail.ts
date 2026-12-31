export type MailSettings = {
  host: string
  port: number
  secure: boolean
  username: string
  senderEmail: string
  senderName: string
  revision: string | null
  hasPassword: boolean
}

export function sameMailAccount(
  a: Pick<MailSettings, 'host' | 'port' | 'secure' | 'username'>,
  b: Pick<MailSettings, 'host' | 'port' | 'secure' | 'username'>,
) {
  return (
    a.host === b.host.trim().toLowerCase() &&
    a.port === b.port &&
    a.secure === b.secure &&
    a.username === b.username.trim()
  )
}
