# Maal agent guard plugin

Cloud threads in a Claude project load a repository's `CLAUDE.md` and skills, but
[not the hooks or deny rules](https://code.claude.com/docs/en/claude-projects#what-threads-pick-up-from-your-repositories)
in its `.claude/settings.json`, so the agent guard and loop mode did nothing there. Plugins on
the user's claude.ai account do load in cloud threads, hooks included. This plugin carries the
guard in that way.

It applies the rules in `.claude/guards/agent-guard.js` to every session that starts in a Maal
checkout or in the folder directly above one, and loop mode when that checkout has `.claude/loop-mode`. It does nothing in other sessions and
sends no data anywhere. It does not carry the deny rules, so a merge that Mahmoud asks for in a
thread still works outside loop mode.

## Install or update

1. Run `bash scripts/build-guard-plugin.sh` at the repository root. It writes
   `dist/maal-guard.zip` with the current guard inside.
2. Add the zip at [claude.ai/customize/plugins](https://claude.ai/customize/plugins): **Add > Upload plugin**.
3. Start a new thread. Threads that are already open keep the plugins they started with.

The zip holds a copy of the guard. After a change to `agent-guard.js`, raise `version` in
`.claude-plugin/plugin.json`, build again and upload the new zip.

To check that it is loaded, ask a new thread that has the repository to run
`git restore no-such-file`. The guard refuses it; without the guard, git reports an unknown path.
