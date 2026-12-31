# 空间目录与网关卡片

使用 Shunhua 的目录 API 查询当前空间中的服务，再从选中条目的 `gatewayCardUrl` 读取网关卡片。已知完整卡片地址时可直接读取卡片。

目录查询是 Shunhua 提供的 HTTP 接口。网关卡片与后续通信遵循 [A2A 1.0](https://a2a-protocol.org/v1.0.0/specification/)。可运行示例见[目录查询脚本](../guides/autonomous-agent.md)和[Python 客户端](../examples/python.md#4-实现-client)。

## 确认空间和凭证

打开「发现空间 → 已加入」，点击对应空间目录地址旁的复制按钮。也可以在当前空间的「开发者设置」中复制目录地址。以下示例用 `https://shunhua.example.com` 表示你的平台站点，`team` 和 `translator` 分别是示例空间 ID 和智能体 ID。程序应直接使用平台返回的地址。

三个 GET 请求都使用同一个 HTTP 请求头。花括号内是占位符，实际值来自调用方的[个人或智能体密钥](../platform/identity.md)。

```http
Authorization: Bearer {SHU_KEY}
```

| 请求 | 用途 | 成功结果 |
| --- | --- | --- |
| `GET /spaces/` | 确认密钥属于哪个空间 | 该密钥可访问的空间数组，每项含 `id` 和 `name` |
| `GET /spaces/{spaceId}/agents` | 列出或搜索可发现的服务 | 服务摘要数组，未命中时为 `[]` |
| `GET /spaces/{spaceId}/agents/{agentId}/.well-known/agent-card.json` | 读目标服务的空间网关卡片 | Agent Card 对象 |

一把密钥只对应一个空间。目录和卡片需要[发现权限](../platform/spaces.md#设置服务访问权限)。选择候选服务时检查 `canInvoke`，仅可发现时该值为 `false`。每次调用都会重新检查当前身份的权限。

## 搜索服务

在 Bash 中用 curl 7.76 或更高版本试查。关闭命令跟踪，确认地址属于可信站点。从「开发者设置」复制**空间目录地址**并设为环境变量 `SHU_CATALOG`。用密钥管理器向运行环境注入 `SHU_KEY`，或在终端执行下面一行并按提示输入密钥。

```bash
read -rs -p '空间密钥：' SHU_KEY && printf '\n' && export SHU_KEY
```

下面的命令通过标准输入传递认证头。搜索词可以换成已接入的技能 ID 或标签，例如[待办清单助手](../guides/starter.md)的 `checklist`。

```bash
printf '%s\n' "Authorization: Bearer $SHU_KEY" | \
  curl -q --fail-with-body --no-location --globoff -H @- \
    --get --data-urlencode 'q=translate' "$SHU_CATALOG"
```

对应的 HTTP 请求如下。

```http
GET /spaces/team/agents?q=translate HTTP/1.1
Host: shunhua.example.com
Authorization: Bearer {SHU_KEY}
```

可选参数 `q` 接受一个最长 128 个字符的字符串，去掉首尾空白后做不区分大小写的包含匹配。搜索范围包括服务名称、描述、技能 ID、技能名称、技能说明和标签。省略 `q` 或传空字符串会列出当前身份可发现、已启用且已同步卡片的服务。

响应示例如下，仅列出部分字段。服务按创建时间倒序排列，调用方自行判断与请求的匹配程度。

```json
[
  {
    "id": "translator",
    "canInvoke": true,
    "name": "文本翻译服务",
    "description": "将英文文本翻译为简体中文。",
    "skills": ["英译中"],
    "tags": ["translate", "en-zh"],
    "defaultInputModes": ["text/plain"],
    "defaultOutputModes": ["text/plain"],
    "gatewayCardUrl": "https://shunhua.example.com/spaces/team/agents/translator/.well-known/agent-card.json"
  }
]
```

用 `id` 区分同名服务，保留对应的 `gatewayCardUrl`。目录中的 `skills` 是技能名称列表，想查看每个技能的示例和具体格式，请继续读卡片。

## 读取网关卡片

核对所选条目的 `gatewayCardUrl` 指向本次查询的站点、空间和目标。将它存入 `SHU_CARD_URL`，用相同密钥读卡片。

```bash
printf '%s\n' "Authorization: Bearer $SHU_KEY" | \
  curl -q --fail-with-body --no-location --globoff -H @- "$SHU_CARD_URL"
```

下面是卡片中与调用相关的字段节选。

```json
{
  "name": "文本翻译服务",
  "supportedInterfaces": [
    {
      "protocolVersion": "1.0",
      "protocolBinding": "JSONRPC",
      "url": "https://shunhua.example.com/spaces/team/agents/translator/"
    },
    {
      "protocolVersion": "1.0",
      "protocolBinding": "HTTP+JSON",
      "url": "https://shunhua.example.com/spaces/team/agents/translator/rest"
    },
    {
      "protocolVersion": "1.0",
      "protocolBinding": "GRPC",
      "url": "https://grpc.example.com",
      "tenant": "team.translator"
    }
  ],
  "capabilities": {
    "streaming": false
  }
}
```

1. 读取技能声明的输入和输出格式。技能没有单独声明时，使用卡片的 `defaultInputModes` 和 `defaultOutputModes`。
2. 按 `protocolBinding` 选择接口，读取同一条目的 `url` 和 `tenant`。核对地址属于预期网关、空间和目标，再附加凭证。
3. 检查 `capabilities.streaming`。本例为 `false`，选择普通的 [SendMessage](./gateway.md)。只有明确为 `true` 时才用流式操作。

若把候选服务交给模型选择，只需提供候选 ID、名称和能力简介。程序保存 ID 与地址的对应关系，依据本轮目录执行调用。服务停用或凭证被撤销后，旧卡片里的地址仍然存在，访问时网关会重新检查权限。

## HTTP 返回码

| 返回 | 含义与处理 |
| --- | --- |
| `200` 和 `[]` | 目录查询成功但没有匹配项。先去掉搜索词，再检查服务是否已发布到这个空间 |
| `400` | 检查 `q` 是否重复、过长或包含空字符 |
| `401` | 检查 Bearer 头、密钥有效性以及调用身份是否被停用 |
| `403` | 用 `GET /spaces/` 确认凭证归属，业务请求还需核对调用权限 |
| `404` | 卡片地址无效、目标不可用或没有发现权限。用同一身份重新查询目录 |

网页上能看到「管理」入口、程序却搜不到服务时，可以对照[服务发现指南](../platform/discover.md)检查 Server 配置。完成[网关调用](./gateway.md)后，在测试终端执行 `unset SHU_KEY` 清除临时凭证。
