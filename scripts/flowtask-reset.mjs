#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { runtimeDir } from './lib/shared.mjs'

const cwd = process.argv[2] || process.cwd()
const rtDir = runtimeDir(cwd)

if (!fs.existsSync(rtDir)) {
  console.log('No FlowTask Guardian runtime state to reset.')
  process.exit(0)
}

for (const name of fs.readdirSync(rtDir)) {
  if (name === 'agents') continue // keep agent state for safety
  const entry = path.join(rtDir, name)
  const stat = fs.lstatSync(entry)
  if (stat.isDirectory()) {
    fs.rmSync(entry, { recursive: true })
  } else {
    fs.unlinkSync(entry)
  }
}

console.log('FlowTask Guardian runtime state reset (agents preserved).')
