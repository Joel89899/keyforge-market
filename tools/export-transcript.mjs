#!/usr/bin/env node
// Exports the Claude Code conversation for this assignment to docs/ai-conversation.md.
//
// Source: the session logs Claude Code writes live to
//   ~/.claude/projects/<project path with "/" replaced by "-">/<session-id>.jsonl
// Only the session IDs listed in docs/transcript-sessions.txt are exported.
//
// Included: every user prompt and every assistant reply, word for word; slash commands;
//           every tool call with its input and (truncated) result.
// Excluded: system-injected context (instructions, memory, environment attachments),
//           internal reasoning ("thinking" blocks), subagent side chains.
// Redacted: email addresses, plus any pattern listed in tools/transcript-private.txt
//           (gitignored, so the private strings themselves never enter the repo).
//
// After writing, the script verifies the Markdown against the log and scans it for secrets.
// It exits non-zero if verification fails or a secret is found (and then writes nothing).
//
// Usage: node tools/export-transcript.mjs [--check-only]

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LOG_DIR =
  process.env.CLAUDE_LOG_DIR ?? path.join(os.homedir(), '.claude', 'projects', ROOT.replaceAll('/', '-'))
const SESSIONS_FILE = process.env.TRANSCRIPT_SESSIONS ?? path.join(ROOT, 'docs', 'transcript-sessions.txt')
const PRIVATE_FILE = path.join(ROOT, 'tools', 'transcript-private.txt')
const OUT_FILE = path.join(ROOT, 'docs', 'ai-conversation.md')
const CHECK_ONLY = process.argv.includes('--check-only')

const RESULT_MAX_LINES = 60
const RESULT_MAX_CHARS = 6000
const INPUT_MAX_LINES = 80

// Tool calls whose input touches these locations are shown by their one-line summary only: both
// the input (for example a note written to the user's private memory) and the result are left
// out. They concern the user's private notes or configuration, not the assignment.
const PRIVATE_INPUT = [/agent-memory/, /\.claude\/CLAUDE\.md/, /pCloudDrive/]

// ---------- load ----------

function readSessionIds() {
  return fs
    .readFileSync(SESSIONS_FILE, 'utf8')
    .split('\n')
    .map((l) => l.replace(/#.*/, '').trim())
    .filter(Boolean)
}

function loadPrivatePatterns() {
  if (!fs.existsSync(PRIVATE_FILE)) return []
  return fs
    .readFileSync(PRIVATE_FILE, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => new RegExp(l, 'gi'))
}

const sessionIds = readSessionIds()
const privatePatterns = loadPrivatePatterns()

const unlisted = fs
  .readdirSync(LOG_DIR)
  .filter((f) => f.endsWith('.jsonl') && !sessionIds.includes(f.replace(/\.jsonl$/, '')))
for (const f of unlisted) {
  console.warn(`WARNING: session log ${f} is not listed in docs/transcript-sessions.txt and was NOT exported.`)
}

function readEntries(id) {
  const file = path.join(LOG_DIR, `${id}.jsonl`)
  if (!fs.existsSync(file)) throw new Error(`listed session log not found: ${file}`)
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line, i) => {
      try {
        return JSON.parse(line)
      } catch {
        throw new Error(`${id}.jsonl line ${i + 1} is not valid JSON`)
      }
    })
}

// ---------- normalise ----------

let redactionCount = 0
const HOME = os.homedir()
const USERNAME = os.userInfo().username
function redact(text, count = true) {
  // Shorten home-directory paths to "~" (keeps the local username out of the record).
  let out = text.replaceAll(HOME, '~').replaceAll(USERNAME, 'user')
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => {
    if (/@(example\.(com|org|test)|anthropic\.com)$/i.test(m)) return m
    if (count) redactionCount++
    return '[email redacted]'
  })
  for (const re of privatePatterns) {
    out = out.replace(re, () => {
      if (count) redactionCount++
      return '[private detail redacted]'
    })
  }
  return out
}

const stripReminders = (t) => t.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')

// Text blocks the harness adds to a user message; they are not the user's words.
const INJECTED_BLOCK = /^\s*<(browser_instruction|system-reminder|ide_selection|ide_opened_file|task-notification)\b/

function userText(raw) {
  let t = stripReminders(raw)
  t = t.replace(/<pasted_content id="[^"]*">\n?/g, '').replace(/\n?<\/pasted_content id="[^"]*">/g, '')
  return t.trim()
}

function parseCommand(t) {
  const name = t.match(/<command-name>([\s\S]*?)<\/command-name>/)
  if (!name) return null
  const args = t.match(/<command-args>([\s\S]*?)<\/command-args>/)
  return `${name[1].trim()}${args && args[1].trim() ? ' ' + args[1].trim() : ''}`
}

// ---------- build events ----------
// Event kinds: prompt, command, commandOutput, reply, tool, compaction

function buildEvents() {
  const events = []
  const toolsById = new Map()
  for (const id of sessionIds) {
    events.push({ kind: 'session', id })
    for (const e of readEntries(id)) {
      if (e.isSidechain) continue
      const ts = e.timestamp
      if (e.type === 'user') {
        if (e.isCompactSummary) {
          events.push({ kind: 'compaction', ts })
          continue
        }
        const c = e.message?.content
        const blocks = typeof c === 'string' ? [{ type: 'text', text: c }] : (c ?? [])
        for (const b of blocks) {
          if (b.type === 'tool_result') {
            const call = toolsById.get(b.tool_use_id)
            if (call) call.result = b
            continue
          }
          if (b.type !== 'text' || INJECTED_BLOCK.test(b.text)) continue
          if (e.isMeta) continue // harness notes such as <local-command-caveat>
          const cmd = parseCommand(b.text)
          if (cmd) {
            events.push({ kind: 'command', ts, text: cmd })
            continue
          }
          // The user's own shell commands (the ! prefix) and command output are not prompts.
          const shell = b.text.match(/<bash-input>([\s\S]*?)<\/bash-input>/)
          if (shell) {
            events.push({ kind: 'command', ts, text: '! ' + shell[1].trim() })
            continue
          }
          const output = b.text.match(/<(local-command-stdout|local-command-stderr|bash-stdout|bash-stderr)>([\s\S]*?)<\/\1>/)
          if (output) {
            const more = [...b.text.matchAll(/<(bash-stdout|bash-stderr)>([\s\S]*?)<\/\1>/g)].map((m) => m[2].trim())
            events.push({ kind: 'commandOutput', ts, text: (more.length ? more.join('\n') : output[2]).trim() })
            continue
          }
          const text = userText(b.text)
          if (text) events.push({ kind: 'prompt', ts, text })
        }
      } else if (e.type === 'assistant') {
        for (const b of e.message?.content ?? []) {
          if (b.type === 'text' && b.text.trim()) events.push({ kind: 'reply', ts, text: b.text.trim() })
          else if (b.type === 'tool_use') {
            const call = { kind: 'tool', ts, id: b.id, name: b.name, input: b.input, result: null }
            toolsById.set(b.id, call)
            events.push(call)
          }
          // thinking blocks are deliberately not exported
        }
      }
    }
  }
  return events
}

// ---------- render ----------

function fence(text, lang = '') {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length))
  const f = '`'.repeat(longest + 1)
  return `${f}${lang}\n${text}\n${f}`
}

function truncate(text, maxLines, maxChars) {
  const lines = text.split('\n')
  let out = lines.slice(0, maxLines).join('\n')
  let note = ''
  if (lines.length > maxLines) note = `[… ${lines.length - maxLines} more lines not shown]`
  if (out.length > maxChars) {
    out = out.slice(0, maxChars)
    note = `[… output cut at ${maxChars} characters; ${text.length} in total]`
  }
  return { out, note, cut: Boolean(note) }
}

const stats = { prompts: 0, replies: 0, tools: 0, resultsCut: 0, resultsOmitted: 0, commands: 0 }

function toolSummary(call) {
  const i = call.input ?? {}
  return i.description ?? i.file_path ?? i.pattern ?? i.url ?? i.query ?? i.skill ?? ''
}

function renderToolInput(call) {
  const i = call.input ?? {}
  if (call.name === 'Bash') return fence(i.command ?? '', 'bash')
  if (call.name === 'Write') {
    const t = truncate(i.content ?? '', INPUT_MAX_LINES, 8000)
    return `File: \`${i.file_path}\`\n\n${fence(t.out)}${t.note ? `\n\n${t.note} (full file is in the repository)` : ''}`
  }
  if (call.name === 'Edit') {
    return `File: \`${i.file_path}\`\n\nReplaced:\n\n${fence(i.old_string ?? '')}\n\nWith:\n\n${fence(i.new_string ?? '')}`
  }
  return fence(JSON.stringify(i, null, 2), 'json')
}

function resultText(result) {
  const c = result.content
  if (typeof c === 'string') return c
  return (c ?? [])
    .map((x) => (x.type === 'text' ? x.text : `[${x.type} content not shown: binary or attachment]`))
    .join('\n')
}

function renderTool(call) {
  stats.tools++
  const inputJson = JSON.stringify(call.input ?? {})
  if (PRIVATE_INPUT.some((re) => re.test(inputJson))) {
    stats.resultsOmitted++
    const summary = `Tool call: ${call.name}${call.input?.description ? ' — ' + call.input.description : ''}`
    return `<details>\n<summary>${escapeHtml(summary)}</summary>\n\n_Input and result omitted: this call touched the user's private notes or settings outside the project._\n\n</details>`
  }
  let body = `**Input**\n\n${renderToolInput(call)}\n\n`
  if (!call.result) {
    body += '_No result recorded (the call was still running when the log was read, or it was interrupted)._'
  } else {
    const t = truncate(stripReminders(resultText(call.result)), RESULT_MAX_LINES, RESULT_MAX_CHARS)
    if (t.cut) stats.resultsCut++
    body += `**Result${call.result.is_error ? ' (error)' : ''}**\n\n${fence(t.out)}${t.note ? `\n\n${t.note}` : ''}`
  }
  const summary = `Tool call: ${call.name}${toolSummary(call) ? ' — ' + toolSummary(call) : ''}`
  return `<details>\n<summary>${escapeHtml(summary)}</summary>\n\n${body}\n\n</details>`
}

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const fmtTs = (ts) => (ts ? ts.replace('T', ' ').replace(/(\.\d+)?Z$/, ' UTC') : '')

function render(events) {
  const parts = []
  let turn = 0
  let speaker = null
  let firstTs = null
  let lastTs = null
  for (const ev of events) {
    if (ev.ts) {
      firstTs ??= ev.ts
      lastTs = ev.ts
    }
    switch (ev.kind) {
      case 'session':
        parts.push(`<!-- session ${ev.id} -->`)
        break
      case 'compaction':
        parts.push(`> _Context was compacted by Claude Code at ${fmtTs(ev.ts)}; the conversation continues below._`)
        break
      case 'command':
        stats.commands++
        parts.push(`### User ran a command (${fmtTs(ev.ts)})\n\n\`${redact(ev.text)}\``)
        speaker = null
        break
      case 'commandOutput':
        parts.push(fence(redact(ev.text)))
        break
      case 'prompt':
        stats.prompts++
        turn++
        parts.push(`## Turn ${turn}\n\n### User (${fmtTs(ev.ts)})\n\n${redact(ev.text)}`)
        speaker = 'user'
        break
      case 'reply':
        stats.replies++
        if (speaker !== 'claude') parts.push(`### Claude (${fmtTs(ev.ts)})`)
        parts.push(redact(ev.text))
        speaker = 'claude'
        break
      case 'tool':
        if (speaker !== 'claude') parts.push(`### Claude (${fmtTs(ev.ts)})`)
        parts.push(redact(renderTool(ev)))
        speaker = 'claude'
        break
    }
  }
  const header = `# AI conversation record

This file is generated by \`tools/export-transcript.mjs\` from the Claude Code session logs; it is not written by hand.

- **Contains:** every user prompt and every Claude reply for this assignment, word for word, in order; slash commands the user ran; every tool call Claude made, with its input and result.
- **Tool results** are shortened to ${RESULT_MAX_LINES} lines or ${RESULT_MAX_CHARS} characters where longer; each shortened result says so. Results of calls that read the user's private notes or settings outside this project are omitted and marked.
- **Not included:** context injected by the Claude Code harness (system instructions, the user's private memory notes, environment details), Claude's internal reasoning, and unrelated sessions.
- **Redactions:** email addresses and a private list of personal details are replaced with a visible marker.
- **Sessions:** ${sessionIds.join(', ')}
- **Covers:** ${fmtTs(firstTs)} to ${fmtTs(lastTs)}
- **Counts:** ${stats.prompts} prompts, ${stats.replies} reply text blocks, ${stats.commands} commands, ${stats.tools} tool calls (${stats.resultsCut} results shortened, ${stats.resultsOmitted} omitted), ${redactionCount} redactions.

A reply is written to the log only after it is complete, so an export made during a turn ends with the previous complete reply.
`
  return { md: `${header}\n${parts.join('\n\n')}\n`, firstTs, lastTs }
}

// ---------- verify ----------

function verify(md, events) {
  const problems = []
  const prompts = events.filter((e) => e.kind === 'prompt')
  const replies = events.filter((e) => e.kind === 'reply')
  const promptHeadings = (md.match(/^### User \(/gm) ?? []).length
  if (promptHeadings !== prompts.length) {
    problems.push(`prompt count mismatch: log has ${prompts.length}, Markdown has ${promptHeadings}`)
  }
  for (const [kind, list] of [
    ['prompt', prompts],
    ['reply', replies],
  ]) {
    list.forEach((ev, i) => {
      const expected = redact(ev.text, false)
      if (!md.includes(expected)) problems.push(`${kind} #${i + 1} (${fmtTs(ev.ts)}) is not present word for word`)
    })
  }
  return { problems, prompts: prompts.length, replies: replies.length }
}

const SECRET_PATTERNS = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}/],
  ['Anthropic/OpenAI-style key', /\bsk-(ant-)?[A-Za-z0-9_-]{24,}/],
  ['Slack token', /\bxox[abpr]-[A-Za-z0-9-]{10,}/],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  // Postgres URLs with a password, except the documented local-only development password.
  ['database URL with password', /postgres(ql)?:\/\/[^:\s/]+:(?!keyforge_dev_only@)[^@\s]+@/],
  ['encryption key value', /KEY_ENCRYPTION_KEY\s*=\s*['"]?[A-Za-z0-9+/=]{32,}/],
  // Generic assignments, except the fake password the e2e tests use for their throwaway accounts.
  ['generic secret assignment', /\b(api[_-]?key|secret|access[_-]?token|password)\b\s*[:=]\s*['"](?!a-long-test-password['"])[A-Za-z0-9/+_-]{20,}['"]/i],
  ['unredacted email', /[A-Za-z0-9._%+-]+@(?!example\.(com|org|test)\b|anthropic\.com\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/i],
]

// Exact strings known to be fake (test fixtures), listed with reasons in tools/transcript-allowlist.txt.
// Only these literal strings are skipped; the patterns themselves stay strict.
const ALLOWLIST = fs
  .readFileSync(path.join(ROOT, 'tools', 'transcript-allowlist.txt'), 'utf8')
  .split('\n')
  .filter((l) => l.trim() && !l.startsWith('#'))
  .map((l) => l.split('  #')[0].trim())

function scanSecrets(md) {
  const hits = []
  md.split('\n').forEach((line, i) => {
    let checked = line
    for (const fake of ALLOWLIST) checked = checked.replaceAll(fake, '')
    for (const [name, re] of SECRET_PATTERNS) if (re.test(checked)) hits.push(`line ${i + 1}: possible ${name}`)
  })
  return hits
}

// ---------- main ----------

const events = buildEvents()
const { md, firstTs, lastTs } = render(events)
const { problems, prompts, replies } = verify(md, events)
const secrets = scanSecrets(md)

console.log(`sessions: ${sessionIds.join(', ')}`)
console.log(`covers: ${fmtTs(firstTs)} -> ${fmtTs(lastTs)}`)
console.log(
  `prompts: ${prompts}, reply blocks: ${replies}, commands: ${stats.commands}, tool calls: ${stats.tools} ` +
    `(results shortened: ${stats.resultsCut}, omitted: ${stats.resultsOmitted}), redactions: ${redactionCount}`,
)
console.log(problems.length ? `VERIFY FAILED:\n  ${problems.join('\n  ')}` : 'verify: every prompt and reply is present word for word')
console.log(secrets.length ? `SECRET SCAN FAILED:\n  ${secrets.join('\n  ')}` : 'secret scan: clean')

if (problems.length || secrets.length) {
  console.error('Nothing written.')
  process.exit(1)
}
if (!CHECK_ONLY) {
  fs.writeFileSync(OUT_FILE, md)
  console.log(`wrote ${path.relative(ROOT, OUT_FILE)} (${md.length} chars)`)
}
