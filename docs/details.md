# illuminate: the details

The [README](../README.md) covers what illuminate does, installing it and using it. This page is the rest: how it runs
inside each agent, the command-line version, and how it's built.

- [How it runs in Claude Code](#how-it-runs-in-claude-code)
- [How it runs in Codex](#how-it-runs-in-codex)
- [Without the plugin](#without-the-plugin)
- [Use it from the command line (API key)](#use-it-from-the-command-line-api-key)
- [Screens on the map](#screens-on-the-map)
- [How it works](#how-it-works)
- [Packages](#packages)
- [Development](#development)

## How it runs in Claude Code

illuminate runs as an MCP server in Claude Code: your session does the reading and writing, and illuminate checks every
claim and draws the map. Questions you ask on the map go to that same session, and the answers come back to the map.

Once a map is ready, Claude keeps one `illuminate_listen` call open: after two minutes Claude Code moves it to the
background and gives you your terminal back, and when you ask on the map it wakes the session with your question. The
session has to stay open for that. Every 25 minutes or so the call returns and Claude quietly starts another (Claude
Code drops a call that has been quiet for 30 minutes); after about two hours with no questions, illuminate stops
listening. If a question on the map says Claude Code isn't listening, tell Claude "listen to illuminate". If
Claude Code asks before using tools, it asks about illuminate's own once, when you ask for your first map: after that,
handing in answers and listening go through until you restart Claude Code. Edits, commands and screenshots still ask.
(Without the plugin's hooks it asks each time, unless you allow `mcp__illuminate__*`.)

When Claude Code needs your permission while it works for illuminate (to run a command, edit a file), the map asks too:
it shows the command or change, with Allow and Deny. The prompt stays in your terminal as well, and the first answer
counts. Some can only be answered in the terminal (computer use asking to control an app); then
the map says it's waiting for you there. Prompts from anything else you do in that session stay in the terminal.

## While it works

You can stay on the map while your agent answers or builds, in Claude Code and in Codex (this needs the plugin's hooks):
- **Say more.** Type in the question box: the agent hears it after the step it's on.
- **Stop.** It stops after the step it's on. What it already changed stays in your code.
- **Its questions** show on the map, with its options as buttons and room for your own answer.
- **If it stops early**, the map says why when it can (you interrupted it, an error) and offers Try again, which carries on from what is
  already built. Codex doesn't say when it reaches its usage limit, so after about two minutes without a step the map tells
  you to check its window.
- **After a build**, the map you asked on is updated to the change when it touches code the map shows (Before / After),
  and then any map made from it, or that it was made from, that shows the changed code. Each map is updated only if the
  change matters to what it shows. You can ask on the first map again while the others catch up: your question waits its turn.

Moving long tool calls to the background is on by default; if you've turned it off (`CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS=0`),
listening holds your terminal until you ask on the map. Starting Claude Code with
`--dangerously-load-development-channels server:illuminate` is optional: it also pushes questions into the session
when nothing is listening.

Differences from the CLI: Claude works with your session's own tools and permissions, so the read-only tools and the
secret-file guard of the Agent SDK session aren't enforced, only asked for. Everything shown still passes the checker,
and fixes are still applied by illuminate only after you approve them.

## How it runs in Codex

As in Claude Code, your Codex session does the reading and writing, and illuminate checks every claim and draws the map.

Ask for a map in the chat, for example “Map what happens when a user signs up.” illuminate opens your default browser,
and Codex gives you the link in case the tab didn't appear.

Select a box or arrow, type your question on the map, and press Send. illuminate queues a turn in the chat that most
recently opened or made a map, and the checked answer appears on the map. If Codex is busy, the question waits until
its current turn finishes; if the page keeps waiting, say “carry on with illuminate” in that chat. You can also ask in
the Codex chat (select a box or a walkthrough step first to ask about it), and Codex posts the checked reply there.

Asking on the map needs Codex 0.149.0 or later (check with `codex --version`). With an older Codex, the map says so,
and you ask about it in the Codex chat until you update.

When Codex needs your permission while it works for illuminate (to run a command, change a file), the map asks: it shows
the command or change and the folder it runs in, with Allow, Deny and Answer in Codex. Codex doesn't say exactly what
access it wants, so the map tells you the most that allowing it could mean. Codex holds its own prompt back until then, and shows it
when you choose Answer in Codex, when no tab is open on that map, when the map has been out of view for a minute, or
after 5 minutes. It also asks in its own window when it is working on two maps at once. With Codex's auto review on, nothing is
asked on the map: Codex reviews its own requests. Network access is
asked for only in Codex, and so is anything else you do in that chat. This needs the plugin's hooks, which Codex
asks you to review when you install illuminate, and again after each update (`/hooks` in the CLI, **Review hooks** in the
app). Without it everything else works, and Codex asks in its own window.

Differences from Claude Code:
- Codex cuts off a tool call after a minute by default (`tool_timeout_sec`), so illuminate's calls return within about 40
  seconds and Codex picks up where it left off. Long requests come in parts.
- illuminate's tools say they change nothing outside `.illuminate/` and reach nothing beyond this machine, so Codex
  doesn't ask before each one.
- The map's link carries illuminate's access token, so it ends up in your Codex chat history. It only works on your
  machine, and only while illuminate is running.
- As in Claude Code, read-only and the secret-file guard are instructions to Codex, not enforced. Everything shown still
  passes the checker, and fixes are applied only after you approve them.

## Without the plugin

Add illuminate as an MCP server yourself:

```
# Claude Code
claude mcp add --scope user illuminate -- npx -y @johnz4021/illuminate@latest channel

# Codex
codex mcp add illuminate -- npx -y @johnz4021/illuminate@latest channel
```

`@latest` makes npx look for the newest version each time your agent starts illuminate, so restarting it updates
illuminate; without it, npx can keep running the one it downloaded first. Without the plugin there's no
`/illuminate` skill: ask for a map in the chat, for example “Map what happens when a user signs up.” Claude Code's
permission prompts also stay in the terminal, and you can't say more or stop it from the map, since that goes through the
plugin's hooks. To have them anyway, copy the `hooks` in `plugin/hooks/claude-code.json` into your `~/.claude/settings.json`, with `"server":
"illuminate"`, `mcp__illuminate__.*` as the matcher under `PreToolUse`, and the full path to a copy of
`plugin/hooks/step.mjs`. For Codex, copy the `hooks` in `plugin/hooks/codex.json` into `~/.codex/hooks.json`, with the full
path to the same file, and set `tool_timeout_sec = 330` under `[mcp_servers.illuminate]` in
`~/.codex/config.toml` (otherwise Codex stops waiting for the map after a minute).

From a checkout of this repo instead (for working on illuminate):

```
npm i && npm run build
claude mcp add --scope user illuminate -- node "$PWD/packages/server/bin/illuminate.mjs" channel
```

### The skill on its own

`plugin/skills/illuminate/SKILL.md` is a skill in the standard `SKILL.md` format (the plugin installs it in Claude
Code). Copy the `illuminate` folder into `.claude/skills/` (Claude Code), `.agents/skills/` (Codex, Gemini CLI) or
`.cursor/skills/` (Cursor). Your agent then runs illuminate when you ask how something works, and hands you the link.

## Use it from the command line (API key)

```
npm i
npm run build                                              # the viewer
npm run illume -- "What happens when a user signs up?" --repo /path/to/your/repo
```

It prints a link (`http://127.0.0.1:4317/m/<id>?t=<token>`) and opens it. illuminate stops on its own about 30 seconds after
you close its last tab (never while Claude is working), or when you press Stop illuminate on the page. Maps are saved in the target repo under
`.illuminate/maps/`; commit them to share. Other commands:

```
npm run illume -- open --repo <dir>            # maps already made in that repo
npm run illume -- check <map-id> --repo <dir>  # re-check a saved map against the code (exit 1 if a claim fails)
```

Options: `--port <n>` (default 4317), `--no-open`, `--model <id>` (default `claude-opus-5-5`, or `ILLUMINATE_MODEL`).

The published package runs the CLI too, but leaves out the Agent SDK it needs to call Claude on its own (it brings a
whole Claude Code binary, about 250 MB, which the plugin doesn't need). Install the two together:
`npm i -g @johnz4021/illuminate @anthropic-ai/claude-agent-sdk@0.3.296`, then `illume "<question>"`. A checkout
already has it.

Claude access: an `ANTHROPIC_API_KEY` (a logged-in Claude Code also works for your own use, but don't hand illuminate to
others that way: Anthropic doesn't allow products on the Agent SDK to use people's claude.ai sign-in). To keep the key in a file,
`cp .env.example .env` at the root of this checkout and fill it in; the CLI loads it, and your shell's variables win.

To put `illuminate` on your PATH: `npm link -w @illuminate/server`.

### Try it without a model

```
npm run preview
```

The real server and viewer on a throwaway copy of the care-app fixture, with a scripted stand-in for Claude. Nothing
is sent anywhere. Useful for UI work and demos.

## Screens on the map

When a flow starts from something you can see (a button, a form), Claude can put a picture of that screen on the box,
with the button marked. It decides case by case; backend-only maps get none. The usual picture is a wireframe of the
whole page, drawn from the code: its parts (top bar, sidebar, main area) with the one the step is about marked.
Nothing has to be running for that. illuminate checks that each part really belongs to the page and that its text is
in the code; where the parts sit is Claude's reading, so the wireframe says it is approximate. If your app is already
running on localhost, or the repo has an HTML file, illuminate can screenshot it instead with the Chrome you already
have, in a clean profile (pages behind a login show their login page, and Claude then falls back). illuminate never starts your app, and a screen is only shown if the checker
can tie it to the code. Screenshots are saved under `.illuminate/screens/`.

## The design page (an experiment)

A page for working on how an app looks and flows. It shows the part you name as a flow of the app's own screens, drawn
from its code: its colours, fonts, spacing and words, in a phone, a browser or a window. It
reads left to right: each column is one step further in, other ways run below the main one, and dotted arrows go back. Two
fingers move it, a pinch zooms, and See all shows the whole. Beside them is
a conversation with your Claude Code session: open a screen, click anything on it, and ask, wonder or say what should
change. Claude answers, draws versions you can flip between on the screen, or changes the code and updates the drawing,
whatever fits, and you can add to what it is doing while it works. When a reply
names a screen or something on one (a button, a line of text), the canvas goes there and outlines it; click its links
to go from one to the next. Drag screens to reorder them, press + to add one or ×
to take one out: those stay a plan until you press Build, and "What would this break?" looks at the plan first. Every
change to the code has an Undo.

```
npm run preview:ux                                           # a sample app and a scripted Claude; costs nothing
npm run dev-plugin                                           # then, in your project, the command it prints, and /illuminate:ux
npm run illume -- ux "booking a class" --repo <dir>          # from the command line
```

It works for any app whose code you have (React Native, SwiftUI, Flutter, Android, web, desktop), and nothing has to be
installed or run. The screens are drawings, not screenshots, and say so. illuminate looks up every word on them in the code
and names the ones it can't find; how a screen looks can't be checked that way. Names, dates and numbers can be made up.
When the code of a screen is changed somewhere else, its drawing says it is out of date and can be drawn again.

For a Next.js or Vite app with its packages installed (and Chrome, Edge, Brave or Chromium), it can also run a private copy
and show the real screens instead; it asks first, and your `.env` files aren't copied. Undo needs a git repo with at least
one commit, and is forgotten when illuminate stops.

## How it works

What happens behind every map:

1. **Make a map.** A deterministic scan gives Claude a head start (entry points, routes, which requests hit which
   routes, which tables are written). Claude explores with Read/Grep/Glob only and returns the map in a fixed format.
2. **Check every claim.** `check()` re-reads each cited line, verifies calls, requests and imports against code facts,
   and re-runs the search behind every "nothing does X". Claude gets up to two rounds to fix what didn't hold. Anything
   still unconfirmed is shown with a "?", never hidden. The check proves each part is real code; it doesn't prove the
   map covers everything, and each gap shows the search behind it so you can judge that yourself.
3. **Explore.** The viewer draws areas, steps, labeled arrows and red dashed gaps, with a walkthrough Claude wrote. Select
   anything and ask, as a conversation: replies are short and lead with the answer, and the map does the explaining (each reply
   lights up what it's about). Claude explores further when the map isn't enough; what it finds is drawn only if it
   passes the checker. When the question is about the code itself ("what's in this payload?"), the answer comes with
   the lines that show it, each with a note, folded away under the reply until you open them.
4. **Fix from the map.** Ask for a change and Claude proposes a fix, drawn as a green dashed arrow next to the exact diff.
   Nothing changes until you approve. Then illuminate writes exactly that change (refusing if the files changed since),
   re-checks the map, and offers Undo.

## Packages

| Package | What it does |
| --- | --- |
| `@illuminate/facts` | What the code says, read deterministically: imports, symbols, calls, routes, table reads and writes, fetch → route links. TS/JS via oxc, Python and Go via tree-sitter. Carried over from the hackathon harness with its tests. |
| `@illuminate/core` | The map format (`parseMap`), the checker (`check`), map edits, and read-only repo access that never reads secrets. |
| `@illuminate/server` | The Claude map maker and explainer (Agent SDK, read-only tools, secret guard), fixes, the local HTTP/WebSocket server, and the `illume` CLI. |
| `@illuminate/viewer` | The React Flow + ELK viewer: the map, walkthrough, answers, fixes and the input bar. |

## Development

```
npm test           # every package (no model calls; Claude is scripted in tests)
npm run typecheck
npm run build      # the viewer bundle the server serves
```

To test Codex delivery from a built checkout: `node scripts/test-codex-queue.mjs /path/to/codex`. It runs a local Codex
app-server in a temporary home with a scripted model, submits a question through the viewer's HTTP endpoint, and checks
that the queued turn reaches the model and the checked answer is saved.

`packages/core/test/fixtures/care-app` is the reference app: staff convert a patient, the app announces it, nothing
listens, so the welcome email never goes out. `care-app.map.json` is the map of that question.
