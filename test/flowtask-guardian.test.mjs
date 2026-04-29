import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const monitor = path.join(root, 'scripts/flowtask-stop-monitor.mjs')
const statusCli = path.join(root, 'scripts/flowtask-status.mjs')
const resetCli = path.join(root, 'scripts/flowtask-reset.mjs')

async function tempProject() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'flowtask-guardian-'))
}

async function runNode(script, input, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], { stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => stdout += chunk)
    child.stderr.on('data', chunk => stderr += chunk)
    child.on('error', reject)
    child.on('close', code => {
      if (code !== 0) {
        const err = new Error(`Command failed with code ${code}: ${stderr || stdout}`)
        err.stdout = stdout
        err.stderr = stderr
        err.code = code
        return reject(err)
      }
      let json
      try {
        json = JSON.parse(stdout)
      } catch {
        json = undefined
      }
      resolve({
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        json,
      })
    })
    child.stdin.write(JSON.stringify(input))
    child.stdin.end()
  })
}

test('blocks when no FlowTask exists and writes blocked state', async () => {
  const cwd = await tempProject()

  const result = await runNode(monitor, {
    session_id: 'session-no-flowtask',
    cwd,
    hook_event_name: 'Stop',
    stop_hook_active: false,
  })

  assert.equal(result.json.decision, 'block')
  assert.match(result.json.reason, /无法识别当前 FlowTask/)

  const statePath = path.join(cwd, '.sff/.flowtask-runtime/stop-monitor-state.json')
  const state = JSON.parse(await fs.readFile(statePath, 'utf8'))
  assert.equal(state.status, 'blocked')
  assert.equal(state.completed, false)
  assert.equal(state.reason, 'cannot_identify_current_flowtask')
})

test('allows completed machine-readable FlowTask state', async () => {
  const cwd = await tempProject()
  const flowTaskPath = path.join(cwd, '.sff/03-execution/flow_task.md')
  await fs.mkdir(path.dirname(flowTaskPath), { recursive: true })
  await fs.writeFile(flowTaskPath, `# FlowTask\n\n<!-- FLOWTASK_STATE_BEGIN\n{\n  "schema": "flowtask.state.v1",\n  "status": "completed",\n  "current_node": null,\n  "completed_nodes": ["1"],\n  "blocked": false,\n  "completion_signal": {"type": "flowtask_completed", "evidence": []}\n}\nFLOWTASK_STATE_END -->\n`, 'utf8')

  const result = await runNode(monitor, {
    session_id: 'session-completed',
    cwd,
    hook_event_name: 'Stop',
    stop_hook_active: false,
  })

  assert.deepEqual(result.json, { continue: true, suppressOutput: true })

  const state = JSON.parse(await fs.readFile(path.join(cwd, '.sff/.flowtask-runtime/stop-monitor-state.json'), 'utf8'))
  assert.equal(state.status, 'completed')
  assert.equal(state.completed, true)
  assert.equal(state.flowtask_file, '.sff/03-execution/flow_task.md')
})

test('blocks incomplete FlowTask with current node continuation feedback', async () => {
  const cwd = await tempProject()
  const flowTaskPath = path.join(cwd, '.sff/02-planning/flow_task.md')
  await fs.mkdir(path.dirname(flowTaskPath), { recursive: true })
  await fs.writeFile(flowTaskPath, `# FlowTask\n\n<!-- FLOWTASK_STATE_BEGIN\n{\n  "schema": "flowtask.state.v1",\n  "status": "in_progress",\n  "current_node": "2.3-plan-review",\n  "completed_nodes": ["2.1", "2.2"],\n  "blocked": false,\n  "completion_signal": null\n}\nFLOWTASK_STATE_END -->\n`, 'utf8')

  const result = await runNode(monitor, {
    session_id: 'session-incomplete',
    cwd,
    hook_event_name: 'Stop',
    stop_hook_active: false,
  })

  assert.equal(result.json.decision, 'block')
  assert.match(result.json.reason, /2\.3-plan-review/)
  assert.match(result.json.reason, /更新 FLOWTASK_STATE/)
})

test('fails open for recursive stop hook, SubAgent stop, special stop reasons, and active agents', async () => {
  const recursiveCwd = await tempProject()
  assert.deepEqual((await runNode(monitor, { session_id: 's1', cwd: recursiveCwd, hook_event_name: 'Stop', stop_hook_active: true })).json, { continue: true, suppressOutput: true })

  const subagentCwd = await tempProject()
  assert.deepEqual((await runNode(monitor, { session_id: 's2', cwd: subagentCwd, hook_event_name: 'SubagentStop', stop_hook_active: false })).json, { continue: true, suppressOutput: true })

  const rateLimitCwd = await tempProject()
  assert.deepEqual((await runNode(monitor, { session_id: 's3', cwd: rateLimitCwd, hook_event_name: 'Stop', stop_hook_active: false, stop_reason: 'rate_limit' })).json, { continue: true, suppressOutput: true })

  const agentCwd = await tempProject()
  const agentPath = path.join(agentCwd, '.sff/.flowtask-runtime/agents/agent-a.json')
  await fs.mkdir(path.dirname(agentPath), { recursive: true })
  await fs.writeFile(agentPath, JSON.stringify({ agent_id: 'agent-a', session_id: 's4', status: 'running', retrieved: false }), 'utf8')
  assert.deepEqual((await runNode(monitor, { session_id: 's4', cwd: agentCwd, hook_event_name: 'Stop', stop_hook_active: false })).json, { continue: true, suppressOutput: true })
})

test('breaker fails open after repeated blocks for the same session', async () => {
  const cwd = await tempProject()
  const flowTaskPath = path.join(cwd, '.sff/03-execution/flow_task.md')
  await fs.mkdir(path.dirname(flowTaskPath), { recursive: true })
  await fs.writeFile(flowTaskPath, `# FlowTask\n\n<!-- FLOWTASK_STATE_BEGIN\n{\n  "schema": "flowtask.state.v1",\n  "status": "in_progress",\n  "current_node": "3.1-test",\n  "completed_nodes": [],\n  "blocked": false,\n  "completion_signal": null\n}\nFLOWTASK_STATE_END --\>\n`, 'utf8')

  let result
  for (let i = 0; i < 6; i += 1) {
    result = await runNode(monitor, {
      session_id: 'session-breaker',
      cwd,
      hook_event_name: 'Stop',
      stop_hook_active: false,
    })
  }

  assert.deepEqual(result.json, { continue: true, suppressOutput: true })
  const state = JSON.parse(await fs.readFile(path.join(cwd, '.sff/.flowtask-runtime/stop-monitor-state.json'), 'utf8'))
  assert.equal(state.status, 'monitor_failed_open')
  assert.equal(state.reason, 'breaker_threshold_exceeded')
})

test('status and reset commands read and clear runtime state', async () => {
  const cwd = await tempProject()
  const stateDir = path.join(cwd, '.sff/.flowtask-runtime')
  await fs.mkdir(path.join(stateDir, 'stop-monitor-breaker'), { recursive: true })
  await fs.mkdir(path.join(stateDir, 'agents'), { recursive: true })
  await fs.writeFile(path.join(stateDir, 'stop-monitor-state.json'), JSON.stringify({ status: 'completed', completed: true }), 'utf8')
  await fs.writeFile(path.join(stateDir, 'stop-monitor-breaker/session.json'), '{}', 'utf8')
  await fs.writeFile(path.join(stateDir, 'agents/agent.json'), '{}', 'utf8')

  const status = await runNode(statusCli, {}, [cwd])
  assert.match(status.stdout, /completed/)

  const reset = await runNode(resetCli, {}, [cwd])
  assert.match(reset.stdout, /FlowTask Guardian runtime state reset/)

  await assert.rejects(fs.stat(path.join(stateDir, 'stop-monitor-state.json')), /ENOENT/)
})
