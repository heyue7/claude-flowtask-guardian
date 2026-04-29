---
description: Reset FlowTask Guardian runtime state for the current project
argument-hint: '[project-path]'
disable-model-invocation: true
allowed-tools: Bash(node:*)
---

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/flowtask-reset.mjs" $ARGUMENTS`

Confirm the reset action and render the command output as-is.
