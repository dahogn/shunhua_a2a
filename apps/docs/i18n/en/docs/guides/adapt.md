# Adapt an existing agent to A2A

Keep your agent’s language, model and business logic. Identify where it exchanges information with other applications. The direction of the call determines what to add. You can start from a function, HTTP API or command-line tool.

## Run the existing feature first

Choose input you can share and record the current output, errors and duration. A paper lookup function, for example, accepts a DOI and returns a title and year or an explicit message when no record matches. Repeat those inputs after integration.

| What you have | What to add | How to check |
| --- | --- | --- |
| A callable function or HTTP endpoint | An A2A server that describes the skill and maps message content to existing parameters | Use an independent client and compare the result with the function’s output |
| An app that needs to delegate work | An A2A client at the decision point that returns results to the existing workflow | Try one input that needs a call and another that does not. Count requests at the target |
| A server that already receives A2A messages and needs a downstream lookup | A client in the existing request handler | Check both directions and their relationship in the topology |

## Expose an existing feature as a server

1. Start with one skill. Describe its input and output in the Agent Card and include an example that is safe to share.
2. Use a [server SDK request handler](./build-server.md) to parse and validate the message, then call your function or trusted internal endpoint. For an existing command-line app, consider an adapter such as [A2A Serve](https://github.com/a2aproject/a2a-serve).
3. Return a single result in a reply message. If your system returns a job ID, map the A2A task to that job and update its state and artifacts. Advertise only supported operations.
4. Use an independent client to test a match, a missing record and invalid input. See how the [Python paper lookup assistant](../examples/python.md) separates `lookup` and `PaperExecutor`.

## Add a client to an existing workflow

Locate the step that needs external information. For example, look up a DOI when the user asks to verify it and skip the call for a copy edit. Keep the target card URL and credentials in runtime configuration. Have the [client](./build-client.md) send only the required data and check the reply or task state before continuing. If the lookup fails, tell the caller that the information is unverified.

## Check before connecting

Verify the card, service call and results locally. Add A2A support to ordinary endpoints before sharing them. Connector forwards gateway requests to a local A2A server. Its outbound proxy can attach credentials.

Once the tests pass, [choose how to connect](./choose.md) to publish a service or configure a caller identity. You can also give the examples to an [AI coding assistant](./ai-integration.md) and ask it to preserve your stack and supply reproducible verification steps.
