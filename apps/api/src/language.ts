import { AsyncLocalStorage } from 'node:async_hooks'
import { Catch, HttpException, type ArgumentsHost } from '@nestjs/common'
import { BaseExceptionFilter } from '@nestjs/core'
import { englishMessages, isPlatformMessage, type PlatformMessage } from '@shunhua/contracts'
import type { RequestHandler } from 'express'

// 邮件也可能由管理员通过 Better Auth 的服务端 API 触发。只在本次管理请求内沿用发起方的语言。
const language = new AsyncLocalStorage<'zh' | 'en'>()
export const requestLanguage: RequestHandler = (req, res, next) => {
  const lang = req.acceptsLanguages('zh', 'en') === 'en' ? 'en' : 'zh'
  res.vary('Accept-Language')
  language.run(lang, next)
}

export const english = () => language.getStore() === 'en'
export const message = (key: PlatformMessage) => (english() ? englishMessages[key] : key)

@Catch(HttpException)
export class LocalizedExceptions extends BaseExceptionFilter {
  override catch(error: HttpException, host: ArgumentsHost) {
    const body = error.getResponse()
    if (
      english() &&
      typeof body === 'object' &&
      'message' in body &&
      isPlatformMessage(body.message)
    ) {
      return super.catch(
        new HttpException({ ...body, message: message(body.message) }, error.getStatus()),
        host,
      )
    }
    return super.catch(error, host)
  }
}
