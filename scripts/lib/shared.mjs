import fs from 'node:fs'
import path from 'node:path'

export function readStdin() {
  return new Promise(resolve => {
    let data = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', chunk => (data += chunk))
    process.stdin.on('end', () => resolve(data))
  })
}

export function jsonOut(value) {
  process.stdout.write(JSON.stringify(value))
}

export function safeWriteJson(file, value) {
  const dir = path.dirname(file)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8')
}

export function findFlowTask(cwd) {
  const candidates = [
    '.sff/03-execution/flow_task.md',
    '.sff/02-planning/flow_task.md',
    '.sff/01-requirement/flow_task.md',
  ]
  return candidates
    .map(p => path.join(cwd, p))
    .find(p => fs.existsSync(p))
}

const FLOWTASK_STATE_RE = /<!-- FLOWTASK_STATE_BEGIN\n([\s\S]*?)\nFLOWTASK_STATE_END -->/

export function readFlowTaskState(flowTaskFile) {
  const text = fs.readFileSync(flowTaskFile, 'utf8')
  const match = text.match(FLOWTASK_STATE_RE)
  if (!match) return null
  try {
    return JSON.parse(match[1])
  } catch {
    return null
  }
}

export function runtimeDir(cwd) {
  return path.join(cwd, '.sff/.flowtask-runtime')
}

export function stateFile(cwd) {
  return path.join(runtimeDir(cwd), 'stop-monitor-state.json')
}

export function breakerDir(cwd) {
  return path.join(runtimeDir(cwd), 'stop-monitor-breaker')
}

export function breakerFile(cwd, sessionId) {
  return path.join(breakerDir(cwd), `${sessionId}.json`)
}

export function readBreaker(cwd, sessionId) {
  const file = breakerFile(cwd, sessionId)
  if (!fs.existsSync(file)) return 0
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    return typeof data.count === 'number' ? data.count : 0
  } catch {
    return 0
  }
}

export function writeBreaker(cwd, sessionId, count) {
  const file = breakerFile(cwd, sessionId)
  safeWriteJson(file, { count, updated_at: new Date().toISOString() })
}

export function hasActiveOrUnretrievedSubagent(cwd) {
  const agentsDir = path.join(runtimeDir(cwd), 'agents')
  if (!fs.existsSync(agentsDir)) return false
  for (const name of fs.readdirSync(agentsDir)) {
    if (!name.endsWith('.json')) continue
    try {
      const data = JSON.parse(fs.readFileSync(path.join(agentsDir, name), 'utf8'))
      if (data.status === 'running') return true
      if (data.status === 'completed' && data.retrieved === false) return true
    } catch { /* ignore invalid JSON */ }
  }
  return false
}

export function isSpecialStopReason(input) {
  const reason = input.stop_reason || input.stopReason || input.end_turn_reason || input.endTurnReason || input.reason || ''
  const lower = String(reason).toLowerCase()
  const patterns = [
    'context_limit', 'context_window', 'max_tokens',
    'rate_limit', '429', 'quota_exhausted', 'overloaded',
    'authentication_error', '401', '403', 'token_expired',
    'cancel', 'abort',
  ]
  return patterns.some(p => lower.includes(p))
}

export function buildState(input, cwd, flowtaskFile, result) {
  return {
    schema: 'flowtask.stop-monitor.v1',
    session_id: input.session_id,
    cwd,
    flowtask_file: flowtaskFile ? path.relative(cwd, flowtaskFile) : undefined,
    status: result.status,
    completed: result.completed,
    reason: result.reason,
    remaining: result.remaining || [],
    next_action: result.next_action || null,
    stop_hook_active: input.stop_hook_active === true,
    checked_at: new Date().toISOString(),
  }
}
