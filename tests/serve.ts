import { spawn, spawnSync } from 'node:child_process'
import { join } from 'node:path'

const script = join(import.meta.dirname, '../server/index.js')

// The real server on dir/test.db and a free port. cli runs its commands (add-user, add-token) and returns what they print;
// setupCode is the code a server without accounts prints.
export async function serve(dir: string, options: Record<string, string> = {}) {
  const env = { ...process.env, DUSKBOARD_WORKSPACES: '', DUSKBOARD_DB: join(dir, 'test.db'), PORT: '0', ...options }
  const cli = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8' }).stdout.match(/: (\S+)$/m)![1]
  const child = spawn(process.execPath, [script], { env })
  let errors = ''
  child.stderr.on('data', chunk => { errors += chunk })
  let output = ''
  const port = await new Promise<string>((resolve, reject) => {
    child.stdout.on('data', chunk => { output += chunk; const found = output.match(/port (\d+)/); if (found) resolve(found[1]) })
    child.on('exit', code => reject(new Error('The server stopped: ' + code + ' ' + errors)))
  })
  return { url: `http://127.0.0.1:${port}`, cli, setupCode: output.match(/setup code: (\S+)/)?.[1], stop: () => child.kill() }
}
