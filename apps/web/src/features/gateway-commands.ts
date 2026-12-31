export const catalogAddress = (spaceId: string) =>
  location.origin + '/spaces/' + spaceId + '/agents'

// Bash 内建 printf 写入标准输入，密钥不会出现在 curl 的命令行参数中。
export const authorizedCurl = `printf '%s\\n' "Authorization: Bearer $SHU_KEY" | \\
  curl -q --fail-with-body --no-location --globoff -H @-`

export function catalogCommand(url?: string) {
  return `${authorizedCurl} ${url ? fixedEndpoint(url) : '"$SHU_CATALOG"'}`
}

export const cardCommand = `${authorizedCurl} "$SHU_CARD_URL"`

export type TextPart = { text: string; mediaType: string }

function fixedEndpoint(url: string) {
  return "'" + new URL(url).href.replaceAll("'", '%27') + "'"
}

export function nodeSend(part: TextPart, url: string) {
  // -e 源码固定，卡片内容作为独立参数传入。编码后可在 Bash 和 PowerShell 中粘贴。
  return `node --input-type=module -e "
const key = process.env.SHU_KEY
if (key == null || key.trim() === '') throw Error('Set SHU_KEY')
const [url, input] = process.argv.slice(1)
const part = Object.fromEntries(new URLSearchParams(input))
const message = {
  messageId: crypto.randomUUID(), role: 'ROLE_USER', parts: [part],
}
const response = await fetch(url, {
  method: 'POST', redirect: 'error',
  headers: {
    Authorization: 'Bearer ' + key,
    'A2A-Version': '1.0', 'Content-Type': 'application/json',
  },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message } }),
})
if (response.ok === false) throw Error('HTTP ' + response.status)
console.log(JSON.stringify(await response.json(), null, 2))
" -- ${fixedEndpoint(url)} '${new URLSearchParams(part)}'`
}

export function curlSend(part: TextPart, url?: string) {
  // Bash 单引号内只放 ASCII 数据，避免 Windows 终端将中文参数按本地代码页转码。
  const json = JSON.stringify(part).replace(
    /['\u007f-\uffff]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
  )
  const endpoint = url ? fixedEndpoint(url) : '"$SHU_ENDPOINT"'
  return `${authorizedCurl} ${endpoint} \\
  -H "A2A-Version: 1.0" \\
  -H "Content-Type: application/json" \\
  --data-binary '{
    "jsonrpc": "2.0", "id": "rpc-1",
    "method": "SendMessage",
    "params": { "message": {
      "messageId": "'"$RANDOM-$RANDOM-$RANDOM-$RANDOM-$RANDOM-$RANDOM"'",
      "role": "ROLE_USER",
      "parts": [${json}]
    }}
  }'`
}

export const sendCommand = (text: string) => curlSend({ text, mediaType: 'text/plain' })
