// The board's MCP tools over Streamable HTTP at /mcp, for AI apps that reach the server directly: Claude on the web and
// the phone, or any app given the address. Stateless: each POST carries its own sign-in (an OAuth access token or an AI
// token) and gets its own short-lived MCP server, so nothing is kept between requests.
// Repo sync stays on the user's computer (electron/mcp.js and the desktop app): this endpoint never sees their files.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { registerTools, webToolPrefix } from './tools.js'

const instructions = `Duskboard is the user's task board across all their projects. Each task lists the repositories it \
concerns by id: the git remote, lowercased, without scheme or .git, such as github.com/owner/name, or the folder name \
for a repo without a remote. A repository's TODO.md or PLAN.md often holds the detailed plan. On the user's computer, \
Duskboard keeps a block between <!-- duskboard:start --> and <!-- duskboard:end --> lines in step with the board: in \
one of those files, or, where ${webToolPrefix}list_tasks gives planningFiles 'local', in .duskboard/TODO.md in each \
clone, which Git ignores. Change tasks with these tools rather than by editing a block, and write planning prose \
outside it. ${webToolPrefix}repo_changes lists board changes a repository's planning block may not reflect yet.`

// call(tool, args) answers as POST /agent does: { value } or { error }.
export async function handleMcp(req, res, body, call, version) {
  const server = new McpServer({ name: 'duskboard', version }, { instructions })
  registerTools(server, async (tool, args) => {
    const reply = await call(tool, args)
    return 'error' in reply
      ? { isError: true, content: [{ type: 'text', text: reply.error }] }
      : { content: [{ type: 'text', text: JSON.stringify(reply.value, null, 2) }] }
  }, { prefix: webToolPrefix })
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.once('close', () => { void transport.close(); void server.close() })
  await server.connect(transport)
  await transport.handleRequest(req, res, body)
}
