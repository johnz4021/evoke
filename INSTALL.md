# Installing illuminate-ux

For Claude Code. It has been used on macOS; Linux should work too, and Windows hasn't been tried. A coding agent can follow
this for someone, and so can people. If you're the agent: install nothing else without asking first. If your sandbox blocks the network, ask, or give them the commands to run.

There is no account and no API key: it works through your own Claude Code session.

## Steps

1. **Check what you have**, in a terminal:

   ```
   claude --version    # 2.1.275 or later. Older: claude update
   node --version      # 20.19 or later. Older or missing: https://nodejs.org
   ```

2. **If you have the original illuminate plugin**, remove it first. Both are called `illuminate`, so they can't run side by
   side, and this one makes its maps too:

   ```
   claude plugin uninstall illuminate@illuminate
   ```

3. **Install:**

   ```
   claude plugin install illuminate --marketplace johnz4021/illuminate-ux
   ```

4. **Download the part it runs.** It takes up to a minute, once, and exits by itself. Claude Code only waits 30 seconds for a
   plugin to start, which can be too short for a first download, so do it now:

   ```
   npx -y https://github.com/johnz4021/illuminate-ux/releases/download/v0.1.0/illuminate-ux-0.1.0.tgz channel </dev/null
   ```

5. **Check it:** `claude plugin list` shows `illuminate@illuminate-ux`, enabled.

6. **Quit Claude Code and start it again** in your app's folder (`cd your-app && claude`), then type:

   ```
   /illuminate:ux
   ```

   Claude asks which part of the app you want to work on. You can also say it straight away: `/illuminate:ux signing up`.
   A page opens in your browser. It takes a minute or two to find the screens, then they are drawn one after another.

## Updating

```
claude plugin marketplace update illuminate-ux
claude plugin update illuminate@illuminate-ux
```

Then do step 4 again (its link changes with each version) and restart Claude Code.

## Removing it

```
claude plugin uninstall illuminate@illuminate-ux
```

What it saved is in a `.illuminate/` folder in each project you used it in; delete that too if you like.

## If it doesn't work

- **`/illuminate:ux` isn't there:** quit Claude Code completely and start it again. Plugins load when it starts.
- **Claude says it has no illuminate tools:** type `/mcp` in Claude Code. If **plugin:illuminate:illuminate** says "failed" or
  "Connection closed", the download probably wasn't finished. Run step 4, then `/mcp` again, choose it, and **Reconnect**. If step 4
  prints an error about a file in an `_npx` folder, an earlier download was cut off: delete the `_npx/<id>` folder the
  error names and run it again.
- **"Git clone timed out" while installing:** run the install again with more time:
  `CLAUDE_CODE_PLUGIN_GIT_TIMEOUT_MS=300000 claude plugin install illuminate --marketplace johnz4021/illuminate-ux`
- **The page says Claude Code isn't listening:** the session that opened the page has to stay open. In it, say "listen to
  illuminate".
- **You closed the page:** ask Claude to open your design page again. It is saved, with its drawings.
- **Anything else:** [open an issue](https://github.com/johnz4021/illuminate-ux/issues) with what you saw.
