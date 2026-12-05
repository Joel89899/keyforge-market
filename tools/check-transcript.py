#!/usr/bin/env python3
"""Independent check of docs/ai-conversation.md against the raw Claude Code session logs.

Written separately from tools/export-transcript.mjs (different language, simpler parsing rules)
so a bug in the exporter's parser is not repeated here. It confirms:
  1. the number of user prompts in the log equals the number of "### User (" sections, and
  2. every user prompt and every assistant reply text appears in the Markdown word for word
     (after the same visible path and username shortening the exporter applies).
Exit code 1 on any mismatch.

Usage: python3 tools/check-transcript.py
"""
import getpass
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOME = os.path.expanduser("~")
USER = getpass.getuser()
LOG_DIR = os.environ.get("CLAUDE_LOG_DIR") or os.path.join(HOME, ".claude", "projects", ROOT.replace("/", "-"))

with open(os.path.join(ROOT, "docs", "transcript-sessions.txt")) as f:
    sessions = [l.split("#")[0].strip() for l in f if l.split("#")[0].strip()]
with open(os.path.join(ROOT, "docs", "ai-conversation.md")) as f:
    md = f.read()

INJECTED = ("<browser_instruction", "<system-reminder", "<ide_selection", "<ide_opened_file", "<command-", "<local-command")


def shorten(t: str) -> str:
    return t.replace(HOME, "~").replace(USER, "user")


prompts, replies = [], []
for sid in sessions:
    with open(os.path.join(LOG_DIR, sid + ".jsonl")) as f:
        for line in f:
            e = json.loads(line)
            if e.get("isSidechain") or e.get("type") not in ("user", "assistant"):
                continue
            content = e.get("message", {}).get("content")
            blocks = [{"type": "text", "text": content}] if isinstance(content, str) else (content or [])
            if e["type"] == "user":
                if e.get("isMeta") or e.get("isCompactSummary"):
                    continue
                for b in blocks:
                    if b.get("type") == "text" and not b["text"].lstrip().startswith(INJECTED):
                        t = re.sub(r"<system-reminder>.*?</system-reminder>", "", b["text"], flags=re.S)
                        t = re.sub(r'\n?</?pasted_content id="[^"]*">\n?', "", t).strip()
                        if t:
                            prompts.append(t)
            else:
                replies += [b["text"].strip() for b in blocks if b.get("type") == "text" and b["text"].strip()]

# Email addresses are redacted by the exporter; compare with those masked out.
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")


def present(text: str) -> bool:
    parts = EMAIL.split(shorten(text))
    pos = 0
    for p in parts:  # each piece between redactions must appear, in order
        i = md.find(p, pos)
        if i < 0:
            return False
        pos = i + len(p)
    return True


problems = []
headings = md.count("\n### User (")
if headings != len(prompts):
    problems.append(f"log has {len(prompts)} prompts, Markdown has {headings} '### User' sections")
problems += [f"prompt #{i + 1} missing" for i, p in enumerate(prompts) if not present(p)]
problems += [f"reply #{i + 1} missing" for i, r in enumerate(replies) if not present(r)]

print(f"log: {len(prompts)} prompts, {len(replies)} reply blocks; markdown: {headings} prompt sections")
print("\n".join(problems) if problems else "independent check: complete")
sys.exit(1 if problems else 0)
