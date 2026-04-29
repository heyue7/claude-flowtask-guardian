#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { stateFile, runtimeDir } from './lib/shared.mjs'

const cwd = process.argv[2] || process.cwd()
const statePath = stateFile(cwd)

let state
if (fs.existsSync(statePath)) {
  try {
    state = JSON.parse(fs.readFileSync(statePath, 'utf8'))
  } catch {
    state = null
  }
}

if (!state) {
  console.log('No FlowTask Guardian runtime state found for this project.')
  process.exit(0)
}

console.log(`## FlowTask Guardian Status for \`${path.basename(cwd)}\``)
console.log(`- **Status:** ${state.status || 'unknown'}`)
console.log(`- **Completed:** ${state.completed ? 'Yes' : 'No'}`)
console.log(`- **Checked at:** ${state.checked_at || 'unknown'}`)
console.log(`- **Session ID:** ${state.session_id || 'unknown'}`)
if (state.flowtask_file) console.log(`- **FlowTask file:** ${state.flowtask_file}`)
if (state.reason) console.log(`- **Reason:** ${state.reason}`)
if (state.remaining && state.remaining.length) {
  console.log('')
  console.log('### Remaining Nodes')
  for (const r of state.remaining) {
    console.log(`- ${r.node}${r.reason ? ` (${r.reason})` : ''}`)
  }
}
if (state.next_action) {
  console.log('')
  console.log(`### Next Action\n${state.next_action}`)
}
