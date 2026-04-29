# FlowTask Guardian

> **For AI Agents / LLMs reading this:** This is a Claude Code plugin. You should understand how Stop hooks work, the JSON schemas involved, and the fail-open safety mechanisms before modifying or troubleshooting this code.

## What This Is

A Claude Code plugin that registers a `Stop` hook to prevent the main Claude session from stopping while a FlowTask is still incomplete. It uses a **dual-channel design**:

1. **stdout JSON** → Controls Claude's continue/stop behavior via the hook response schema
2. **Structured state file** → `.sff/.flowtask-runtime/stop-monitor-state.json` provides machine-readable completion signals for external orchestrators

## Design Principles

### Why Stop Hooks?

Claude Code's hook system sends JSON to external commands via stdin when events fire. The `Stop` hook specifically triggers when Claude is about to end a session. The hook can:

- Return `{"decision": "block", "reason": "..."}` → Claude receives the reason as feedback and continues working
- Return `{"continue": true, "suppressOutput": true}` → Claude stops normally

This plugin blocks the main session's Stop event when a FlowTask is incomplete, injecting continuation feedback that tells Claude exactly which node to work on next.

### Safety-First: Fail-Open Architecture

The plugin is designed to **never** trap Claude in an infinite loop. It allows (fail-open) in these scenarios:

| Scenario | Detection | Action |
|---|---|---|
| Recursive hook call | `stop_hook_active === true` | Allow immediately |
| SubAgent stopping | `hook_event_name === "SubagentStop"` | Allow immediately |
| Rate limiting | `stop_reason` contains `rate_limit` / `429` | Allow immediately |
| Context exhaustion | `stop_reason` contains `context_limit` / `max_tokens` | Allow immediately |
| Auth errors | `stop_reason` contains `401` / `403` | Allow immediately |
| User cancellation | `stop_reason` contains `cancel` / `abort` | Allow immediately |
| Active SubAgent waiting | `.sff/.flowtask-runtime/agents/*.json` shows `status: "running"` | Allow immediately |
| Breaker threshold | 5 consecutive blocks for same session | Allow + write `monitor_failed_open` state |

### State Machine

```
Stop Hook Triggered
    |
    v
stop_hook_active? ----YES----> Allow
    | NO
    v
SubagentStop? --------YES----> Allow
    | NO
    v
Special stop reason? --YES----> Allow
    | NO
    v
Active SubAgent? -----YES----> Allow
    | NO
    v
Find FlowTask file (03-execution > 02-planning > 01-requirement)
    |
    v
FlowTask found? ------NO-----> Block ("cannot identify FlowTask")
    | YES
    v
Parse FLOWTASK_STATE
    |
    v
Status == "completed"? -YES--> Allow + write completion state
    | NO
    v
Breaker >= 5? --------YES----> Allow + write `monitor_failed_open`
    | NO
    v
Increment breaker counter
    |
    v
Block with continuation feedback (current node + next action)
```

## File Structure

```
flowtask-guardian/
  plugin.json                  # Plugin manifest for Claude Plugins Market
  hooks/
    hooks.json                 # Registers the Stop hook command
  scripts/
    flowtask-stop-monitor.mjs  # Core Stop hook implementation
    flowtask-status.mjs        # CLI: read runtime state
    flowtask-reset.mjs         # CLI: clear runtime state
    lib/
      shared.mjs               # Shared: state parsing, breaker, agent detection
  commands/
    flowtask-status.md         # Slash command: /flowtask-status
    flowtask-reset.md          # Slash command: /flowtask-reset
  test/
    flowtask-guardian.test.mjs # Automated tests (6/6 passing)
  examples/
    .sff/03-execution/flow_task.md  # Example FlowTask with FLOWTASK_STATE block
```

## How to Use (For AI Agents)

### 1. Installation

Add this plugin to Claude Code via the Plugins Market, or clone into `.claude/plugins/`.

### 2. FlowTask State Protocol

In your FlowTask markdown files, embed a machine-readable state block:

```markdown
<!-- FLOWTASK_STATE_BEGIN
{
  "schema": "flowtask.state.v1",
  "status": "in_progress",
  "current_node": "3.2-browser-verification",
  "completed_nodes": ["3.1-main-batch"],
  "blocked": false,
  "completion_signal": null
}
FLOWTASK_STATE_END -->
```

When complete:

```markdown
<!-- FLOWTASK_STATE_BEGIN
{
  "schema": "flowtask.state.v1",
  "status": "completed",
  "current_node": null,
  "completed_nodes": ["3.1", "3.2", "3.3"],
  "blocked": false,
  "completion_signal": {
    "type": "flowtask_completed",
    "completed_at": "2026-04-29T12:00:00+08:00",
    "evidence": ["path/to/evidence.md"]
  }
}
FLOWTASK_STATE_END -->
```

**Important:** The hook parses the first `FLOWTASK_STATE_BEGIN...FLOWTASK_STATE_END` block it finds. The `status` field must be `"completed"` or have a non-null `completion_signal` for the hook to allow stopping.

### 3. SubAgent Lifecycle Tracking

To enable the "wait for SubAgent" fail-open behavior, write agent state files:

**On SubAgent launch:**
```bash
echo '{"agent_id":"agent_xxx","session_id":"...","status":"running","retrieved":false}' \
  > .sff/.flowtask-runtime/agents/agent_xxx.json
```

**On SubAgent completion:**
```bash
echo '{"agent_id":"agent_xxx","session_id":"...","status":"completed","retrieved":false}' \
  > .sff/.flowtask-runtime/agents/agent_xxx.json
```

**When main session retrieves result:**
```bash
echo '{"agent_id":"agent_xxx","session_id":"...","status":"completed","retrieved":true}' \
  > .sff/.flowtask-runtime/agents/agent_xxx.json
```

### 4. Runtime State File

The hook writes to `.sff/.flowtask-runtime/stop-monitor-state.json` on every invocation:

```json
{
  "schema": "flowtask.stop-monitor.v1",
  "session_id": "sess_xxx",
  "cwd": "/path/to/project",
  "flowtask_file": ".sff/03-execution/flow_task.md",
  "status": "incomplete",
  "completed": false,
  "reason": "flowtask_incomplete",
  "remaining": [{"node": "3.2-browser-verification", "reason": "node_in_progress"}],
  "next_action": "继续执行当前节点，完成后更新 FLOWTASK_STATE",
  "stop_hook_active": false,
  "checked_at": "2026-04-29T12:00:00+08:00"
}
```

External orchestrators can poll this file to determine if a FlowTask round is complete.

### 5. Commands

- `/flowtask-status [path]` — Read the current runtime state
- `/flowtask-reset [path]` — Clear runtime state (preserves agent files)

## Hook JSON Schema Reference

**Input (from Claude Code to hook via stdin):**

```json
{
  "session_id": "string",
  "transcript_path": "string",
  "cwd": "string",
  "permission_mode": "string",
  "agent_id": "string",
  "agent_type": "string",
  "hook_event_name": "Stop",
  "stop_hook_active": false,
  "last_assistant_message": "string"
}
```

**Output (from hook to Claude Code via stdout):**

Block (continue working):
```json
{"decision": "block", "reason": "FlowTask 未完成。当前节点：3.2-browser-verification。请继续执行下一步，并在完成后更新 FLOWTASK_STATE。"}
```

Allow (stop normally):
```json
{"continue": true, "suppressOutput": true}
```

## Testing

```bash
npm test
```

Tests cover:
- Missing FlowTask → blocked state
- Completed FlowTask → allowed
- Incomplete FlowTask → blocked with node feedback
- Recursive stop hook → allowed
- SubAgentStop → allowed
- Special stop reasons → allowed
- Active SubAgent → allowed
- Breaker threshold → allowed after 5 blocks
- Status/Reset commands → work correctly

## License

MIT
