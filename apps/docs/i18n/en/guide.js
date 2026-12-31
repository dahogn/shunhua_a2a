export const categories = {
  开始使用: 'Getting started',
  使用指南: 'Using Shunhua',
  部署与运维: 'Deployment and operations',
  开发指南: 'Developer guides',
  接入智能体: 'Connect an agent',
  '已支持 A2A 协议': 'Already supports A2A',
  '尚未支持 A2A 协议': 'Needs A2A support',
  开发示例: 'Code examples',
  进阶开发: 'Advanced development',
  'API 参考': 'API reference',
  协作案例: 'Collaboration examples',
}

export const articles = {
  index: ['What is Shunhua?', 'choose a guide for deploying, trying or integrating Shunhua'],
  quickstart: [
    'Call your first agent',
    'send a message in the playground and check the gateway record',
  ],
  'concepts/architecture': [
    'Architecture',
    'trace a request through the console, Connector and gateway, including authorization and logging',
  ],
  'platform/spaces': [
    'Spaces and members',
    'review sharing, member permissions and ownership transfers',
  ],
  'platform/register': [
    'Connect a server directly',
    'register a reachable card, configure upstream authentication and verify a call',
  ],
  'platform/identity': [
    'Identities and credentials',
    'choose a caller identity, configure a space key and verify attribution',
  ],
  'platform/discover': ['Service discovery', 'find an agent and retrieve its gateway card'],
  'platform/observe': [
    'Call topology and history',
    'find a request in the topology and verify its messages and task state',
  ],
  'deployment/install': [
    'Single-host deployment',
    'install Shunhua, set up an administrator and verify the sample service',
  ],
  'deployment/network': [
    'Networking and limits',
    'configure the public URL, internal services, limits and timeouts',
  ],
  'deployment/operations': [
    'Updates, backup and recovery',
    'back up the deployment, test recovery and plan a cross-team trial',
  ],
  'guides/existing-agents': [
    'Integration principles and architecture',
    'compare direct A2A calls with the gateway and trace the roles of the catalog, Connector and call topology',
  ],
  'guides/choose': [
    'Choose how to connect',
    'choose a path based on existing A2A support and gateway reachability',
  ],
  'guides/connect-client': [
    'Connect a client',
    'configure a caller identity and target gateway card for an existing client and verify the call',
  ],
  'guides/adapt': [
    'Adapt an existing agent to A2A',
    'add the A2A capabilities an existing function or endpoint needs in its current language and framework',
  ],
  'examples/python': [
    'Python paper lookup assistant',
    'run a Python server and client and compare the same lookup directly and through the gateway',
  ],
  'guides/starter': [
    'Node.js checklist assistant',
    'publish the Node.js checklist assistant and delegate a message to another agent',
  ],
  'guides/connector': [
    'Connect via Connector',
    'share a local A2A server over a reverse tunnel and optionally proxy client requests',
  ],
  'guides/build-server': [
    'Build an A2A server',
    'declare an Agent Card, handle requests and verify the returned message or task',
  ],
  'guides/build-client': [
    'Build an A2A client',
    'read a card, construct an A2A request and handle responses and tasks',
  ],
  'guides/autonomous-agent': [
    'Dynamic discovery and calls',
    'implement catalog lookup, service selection and call limits in a client',
  ],
  'guides/ai-integration': [
    'Integrate with an AI coding assistant',
    'define the scope and verification steps for an AI-assisted integration',
  ],
  'reference/catalog': [
    'Space catalog and gateway cards',
    'query agents and card URLs through the catalog API',
  ],
  'reference/gateway': [
    'Gateway and tasks',
    'send unary and streaming requests, track tasks and troubleshoot errors',
  ],
  'reference/compatibility': [
    'Protocol compatibility',
    'check the supported versions, transports and tested tools',
  ],
  'examples/team': [
    'Two teams sharing services',
    'test delegation between a service shared via Connector and a registered service, then verify the calls as a third member',
  ],
  'examples/research-lab': ['Research Lab', 'verify multi-level calls and outputs using task IDs'],
  'concepts/what-is-a2a': [
    'A2A servers and clients',
    'decide whether your app needs to receive requests, send them or do both',
  ],
  'concepts/how-it-works': [
    'Messages, tasks and artifacts',
    'follow the relationship between A2A messages, task states and artifacts',
  ],
}
