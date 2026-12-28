You are running one code review as part of an evaluation of a code-review skill. Work only inside the repository at REPO (a small two-commit git repo). Do not read any other checkout of this project on this machine, do not use the network, and do not look for later versions of this code: the review must be based only on what is in REPO.

Task: run the `code-review` skill (Skill tool, skill name `code-review`) with fixed point `HEAD~1`, i.e. review the diff `git diff HEAD~1...HEAD` in REPO. If the Skill tool is not available to you, read ~/.claude/skills/code-review/SKILL.md and follow its process exactly (both axes; if you cannot spawn sub-agents, do the Standards pass and the Spec pass yourself, one after the other, as two separate reports).

Answers to the questions the skill would otherwise ask:
- Fixed point: HEAD~1.
- Spec source: there is no issue or PRD. Use the HEAD commit message (`git log -1 --format=%B`) as the spec.
- Standards sources: every standards document present in the repo root (CLAUDE.md, AGENTS.md, and REVIEW.md if it exists), plus the skill's smell baseline.
- There is no docs/agents/issue-tracker.md; do not run any setup skill, do not ask questions, do not modify the repo.
SCOPE

When finished, write the full aggregated report (the `## Standards` and `## Spec` sections plus the one-line summary, verbatim) to OUT using the Write tool, and reply with the same report text. Do not shorten findings in the file.
