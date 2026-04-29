---
description: Show FlowTask Guardian runtime state for the current project
argument-hint: '[project-path]'
disable-model-invocation: true
allowed-tools: Bash(node:*)
---

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/flowtask-status.mjs" $ARGUMENTS`

Render the command output as-is. It contains markdown formatted status information.
