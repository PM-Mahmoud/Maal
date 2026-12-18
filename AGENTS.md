# HelloMaal: instructions for coding agents

The rules for working on this repository are in [CLAUDE.md](CLAUDE.md). Read it
first, whichever agent tool you are. It covers what the app does, the stack,
the design system, the pull request flow, the engineering rules and the rules
for several agents working at once.

- Review rules: [REVIEW.md](REVIEW.md)
- Auth model, data flow and trade-offs: [docs/architecture.md](docs/architecture.md)
- Each subsystem's files and tests: [docs/subsystems.md](docs/subsystems.md)
- Checks to run before finishing: `bash scripts/check.sh`
- Commands an agent may not run, and why: [docs/security/agent-guardrails.md](docs/security/agent-guardrails.md)
- Deploying: [DEPLOY.md](DEPLOY.md)

This file used to be a handoff document from June 2026. Its content had gone
out of date (pricing, providers, known issues), so it was replaced with this
pointer; the old text is in the git history.
