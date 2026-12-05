import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = dirname(
  fileURLToPath(new URL('../package.json', import.meta.url))
)
const workspaceRoot = dirname(dirname(projectRoot))

export const parseDotEnv = (content: string): Record<string, string> => {
  const entries: Record<string, string> = {}
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim()
    if (line.length === 0 || line.startsWith('#')) continue
    const normalized = line.startsWith('export ')
      ? line.slice('export '.length).trim()
      : line
    const separator = normalized.indexOf('=')
    if (separator <= 0) continue
    const key = normalized.slice(0, separator).trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(key)) continue
    let value = normalized.slice(separator + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    entries[key] = value
  }
  return entries
}

export const loadWorkspaceDotEnv = (
  environment: NodeJS.ProcessEnv = process.env,
  dotEnvPath = join(workspaceRoot, '.env')
): Record<string, string> => {
  const merged: Record<string, string> = {}
  if (existsSync(dotEnvPath)) {
    const parsed = parseDotEnv(readFileSync(dotEnvPath, 'utf8'))
    for (const [key, value] of Object.entries(parsed)) {
      merged[key] = value
    }
  }
  for (const [key, value] of Object.entries(environment)) {
    if (value !== undefined) {
      merged[key] = value
    }
  }
  return merged
}

if (import.meta.main) {
  const env = loadWorkspaceDotEnv()
  const electronBinary = join(
    workspaceRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'electron.cmd' : 'electron'
  )
  const command = existsSync(electronBinary) ? electronBinary : 'electron'
  const child = Bun.spawn([command, '.'], {
    cwd: projectRoot,
    env,
    stderr: 'inherit',
    stdin: 'inherit',
    stdout: 'inherit',
  })
  process.exit(await child.exited)
}
