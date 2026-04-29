#!/usr/bin/env node
import {
  readStdin,
  jsonOut,
  safeWriteJson,
  findFlowTask,
  readFlowTaskState,
  stateFile,
  breakerFile,
  readBreaker,
  writeBreaker,
  hasActiveOrUnretrievedSubagent,
  isSpecialStopReason,
  buildState,
} from './lib/shared.mjs'

function allow() {
  jsonOut({ continue: true, suppressOutput: true })
  process.exit(0)
}

function block(reason, input, cwd, flowtaskFile, result) {
  const state = buildState(input, cwd, flowtaskFile, result)
  safeWriteJson(stateFile(cwd), state)
  jsonOut({ decision: 'block', reason })
  process.exit(0)
}

function allowAndWrite(input, cwd, flowtaskFile, result) {
  const state = buildState(input, cwd, flowtaskFile, result)
  safeWriteJson(stateFile(cwd), state)
  allow()
}

const input = JSON.parse(await readStdin())
const cwd = input.cwd || process.cwd()

// Fail-open: recursive stop hook
if (input.stop_hook_active === true) {
  allowAndWrite(input, cwd, undefined, { status: 'bypassed', completed: false, reason: 'stop_hook_active' })
}

// Fail-open: SubAgent stop
if (input.hook_event_name === 'SubagentStop') {
  allowAndWrite(input, cwd, undefined, { status: 'bypassed', completed: false, reason: 'subagent_stop' })
}

// Fail-open: special stop reasons (rate limit, context limit, auth errors, cancel)
if (isSpecialStopReason(input)) {
  allowAndWrite(input, cwd, undefined, { status: 'bypassed', completed: false, reason: 'special_stop_reason' })
}

// Fail-open: active or unretrieved SubAgent
if (hasActiveOrUnretrievedSubagent(cwd)) {
  allowAndWrite(input, cwd, undefined, { status: 'bypassed', completed: false, reason: 'active_subagent' })
}

const flowtaskFile = findFlowTask(cwd)
if (!flowtaskFile) {
  block(
    '无法识别当前 FlowTask。请检查 .sff/01-requirement、.sff/02-planning、.sff/03-execution 下的 flow_task.md，并继续推进当前阶段。',
    input,
    cwd,
    undefined,
    { status: 'blocked', completed: false, reason: 'cannot_identify_current_flowtask' }
  )
}

const state = readFlowTaskState(flowtaskFile)
if (!state) {
  block(
    'FlowTask 文件缺少机器可读状态区块（FLOWTASK_STATE）。请读取当前 FlowTask 主文件和节点文件，继续执行下一个未完成节点；完成后更新 FLOWTASK_STATE。',
    input,
    cwd,
    flowtaskFile,
    { status: 'blocked', completed: false, reason: 'missing_flowtask_state' }
  )
}

// Completion check
if (state.status === 'completed' || state.completion_signal) {
  allowAndWrite(input, cwd, flowtaskFile, {
    status: 'completed',
    completed: true,
    reason: 'flowtask_completed',
    remaining: [],
    next_action: null,
  })
}

// Breaker: count consecutive blocks per session
const BREAKER_THRESHOLD = 5
const blockCount = readBreaker(cwd, input.session_id)
if (blockCount >= BREAKER_THRESHOLD) {
  allowAndWrite(input, cwd, flowtaskFile, {
    status: 'monitor_failed_open',
    completed: false,
    reason: 'breaker_threshold_exceeded',
    remaining: [],
    next_action: null,
  })
}
writeBreaker(cwd, input.session_id, blockCount + 1)

// Block with continuation feedback
const currentNode = state.current_node || 'unknown'
const reason = `FlowTask 未完成。当前节点：${currentNode}。请继续执行下一步，并在完成后更新 FLOWTASK_STATE。`
block(reason, input, cwd, flowtaskFile, {
  status: 'incomplete',
  completed: false,
  reason: 'flowtask_incomplete',
  remaining: [{ node: currentNode, reason: 'node_in_progress' }],
  next_action: '继续执行当前节点，完成后更新 FLOWTASK_STATE',
})
