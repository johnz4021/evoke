# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Evoke

Working on how an app looks and flows, on its own screens, with Claude Code beside them. Read `README.md`, then "How the
pieces fit" below. It is a product of its own (public, at github.com/johnz4021/evoke) and only about flows. It began in the
code of illuminate (github.com/johnz4021/illuminate, checked maps of how code works), which is a separate project: nothing here
draws, lists or mentions maps of code, and don't bring that back. Private notes (named in `.gitignore`) stay out of git.

## The skill (`skill/evoke`)

The same page as a claude.ai artifact, with a skill in place of the server, for anything that goes step by step. `SKILL.md` and
`frames.md` are what Claude is told; `page/` is built, so don't edit it: `npm run skill` builds the page (`viewer/src/artifact`,
`vite.artifact.config.ts`) and copies it in. The documents it reads are in `viewer/src/artifact/docs.ts`; keep `frames.md` true to
them. Claude writes `flow`, `frames` and `replies` and the page writes `turns` and `yours` (the first turn, their question, is
Claude's too), so neither overwrites the other. What can be edited on a frame is only what exists in the project as something to
change. The rules below about the server, checking and Undo are the plugin's.

## Rules

- **The agent decides, the code doesn't.** Whether to talk, draw or build is Claude's judgement. The prompts say what it has and
  what each part of its output is; don't add rules, sorting of messages or a layer that judges what people say.
- **The model writes, the code checks.** Every screen and arrow of the flow as the app has it cites lines of code, and
  `check()` in `@evoke/core` looks them up each time it is shown. A model never sets that itself. One checker: don't fork it.
- **Say what is known, and no more.** Drawings aren't screenshots, and the page says so; words on them that aren't in the code are named.
- **How a flow is saved is the one-way door.** Change `packages/core/src/format.ts`, `drawing.ts` or what `store.ts` keeps
  deliberately, with tests: files people have must keep opening. It is an older, wider shape than the agent is asked for
  (`written` and `applyPatch` in `maker.ts` turn one into the other).
- **Any kind of app.** Nothing may need the app to run, or be in a particular language or framework.
- **Writes only what was asked for.** Evoke itself writes to a project only under `.evoke/`. Asking for a change on the
  page, or pressing Go with this one, is the approval to change code; each has an Undo. Only one agent edits at a time.
- **Drawings can't run anything**: checked (`core/src/drawing.ts`), sandboxed, and served under rules that allow no scripts and
  nothing from the internet.
- **All model calls go through one `Agent`** (`packages/server/src/agent.ts`): read-only tools, the secret guard,
  structured output. Tests inject a scripted `Agent`; `npm test` never calls a model.
- **Nothing shared with illuminate.** Both can be installed: Evoke has its own folder (`.evoke/`), cache, tools and hooks. In code that
  looks for its own tools, match `evoke_` as a whole name: "revoke" ends in evoke.
- **Never read secrets.** `.env*`, keys and similar files are refused by `createRepoReader`. Paths in flows must stay inside
  the project.
- **No model calls in `@evoke/facts` or `@evoke/core`.** They must be deterministic and fast.
- **Plain English in anything a person reads.**
- TypeScript strict, with `noUncheckedIndexedAccess`. Vitest. Pin dependency versions exactly.
- **Don't guess Agent SDK or Claude Code APIs** (channels, MCP Apps, hooks). Check the docs first.
- **Each agent's behaviour lives in its own file.** What differs between Claude Code and Codex (how work reaches the
  agent between turns, its tools, what it is told) is in `packages/server/src/hosts/` (`claude-code.ts`, `codex.ts`),
  and only `host.ts` tells them apart. `channel.ts` and the viewer never ask which agent is connected: the channel asks
  its host adapter, and the page is told what it needs (`asks`). `test/hosts.test.ts` checks this.

## Commands

```
npm i
npm test             # every package, no model calls
npm run typecheck
npm run build        # viewer bundle (the server serves packages/viewer/dist)
npm run preview      # a flow with a scripted Claude, on a copy of a small booking app that really runs
PREVIEW_EMPTY=1 npm run preview               # the same in an empty project
npm run dev-plugin   # the Claude Code plugin running this checkout, for `claude --plugin-dir`
npm run evoke -- "<part of the app>" --repo <dir>   # the real thing from a terminal (uses Claude)

npm test -w @evoke/core -- test/check.test.ts      # one file
npm test -w @evoke/server -- -t "<test name>"      # one test by name
npm run dev -w @evoke/viewer   # Vite on :5317, proxies /api and /ws to a server on EVOKE_SERVER_PORT (4317)
```

- No build step for the TS packages: every `package.json` points `main` at `src/index.ts`, and `bin/evoke.mjs`
  runs the CLI through tsx. Only the viewer is built, so rebuild it after viewer changes before `npm run evoke` or trying the
  dev plugin (`preview` and `dev-plugin` rebuild for you).
- Vitest only picks up `test/*.test.ts` (not nested). Fixture directories are excluded from each `tsconfig`.

## Context

- Packages: `facts` (deterministic code facts) → `core` (how a flow is saved, the checker, what a drawing may be, safe reads) → `server`
  (making flows, drawings, the conversation, HTTP/WebSocket server, CLI) → `viewer` (React Flow, its own layout). The viewer imports server and
  core types only (`import type`), never their runtime code.
- The skill is `plugin/skills/evoke/SKILL.md`. The Claude Code plugin is `plugin/`, called
  `evoke` like its one skill (`/evoke`, in full `/evoke:evoke`), its server and the marketplace in
  `.claude-plugin/marketplace.json`. Codex's manifests are kept in step but haven't been
  tried here, and the README says Claude Code only.
- Publishing: not on npm (`release/package.json` is private). The plugin starts `npx -y <url of a .tgz on this repo's GitHub
  release> channel`. `npm run release` builds `release/`: server, core and facts bundled by esbuild into one file, with the
  plain-JavaScript dependencies bundled in too (their licences in `THIRD_PARTY_LICENSES`), plus the built viewer
  without source maps. Claude Code stops a plugin's server that hasn't started within 30 s, and stopping `npx`
  mid-install leaves a half-written copy it then reuses, so the first download is kept small, and is a step of its own in the install (30 to 50 s on a slow connection, mostly
  npm looking up the oxc parsers' builds for every platform): only the oxc
  parsers stay dependencies (pinned; npm picks their per-platform native build), the Python and Go grammars are copied
  in as just the four tree-sitter files used (`dist/tree-sitter`, the runtime as `.cjs`; `initTreeSitter` looks there
  first), and the Agent SDK is an optional peer (a ~250 MB Claude Code binary only the standalone CLI uses;
  `sdkAgent` loads it on first use). For a new version: change it in `release/package.json`, both `plugin.json`s, and in the
  download link in `plugin/.claude-plugin/plugin.json`, `plugin/.codex-mcp.json`, README.md, INSTALL.md and the skill's step 5
  (`test/release.test.ts` checks they agree); `npm run release`, `cd release && npm pack`, `gh release create v<version>
  evoke-<version>.tgz`; then push. The release comes before the push: the plugin comes from the repo, its server
  from the release. Nothing checks for newer versions: npm's `evoke` is someone else's.
- `@evoke/facts` (more than flows need: the head start uses its ways in, routes and components) was carried over from the hackathon harness (`../Speedhacks-project/packages/core`) with its tests.
  The harness is a separate project; don't import from it or edit it from here.
- Test fixtures: `packages/facts/test/{alias-repo,fixture-py,fixture-go}` and `packages/core/test/fixtures/care-app`,
  `packages/server/test/fixtures/booking-app`. The care app's `.env` holds a fake key for the secret-refusal tests.

## How the pieces fit

- **Scan** (`facts/src/scan.ts`): in a git repo `listRepoFiles` is what git tracks or would track, so nothing a
  `.gitignore` names is read; elsewhere it walks the folder.
- **Make** (`server/src/maker.ts`): `headStart` (`hints.ts`: ways in, routes, components by file, folders; tests and fixtures left
  out) seeds the prompt (`flowPrompt` in `prompts.ts`) → the `Agent` returns `screens` and `arrows` (`FLOW_SCHEMA`) → `check`.
  What the code doesn't back goes back for up to two rounds that return only changes (`FLOW_PATCH_SCHEMA`); a draft that
  can't be read at all is asked for again whole. The best-checked one wins.
- **A flow's page** (`evoke_flow`, `/evoke`, `evoke "<part>"`; `/ux/<id>`, `ux.tsx` and `ux-*` in the viewer): the
  app's flow is made of its screens, drawn from the code and changed there.
  - *Starting a flow* (`ux-start.tsx`, `ux-menu.tsx`; `FLOW_SCHEMA`, `startFlow` and `flows` in `server.ts`): the page at `/` asks "What do
    you want to work on?" and lists the flows; `/evoke` on its own opens it, and the title of a flow is
    a menu of them with New flow. One box for a part of the app, a change to one, something it doesn't have, or a new app:
    the first request looks in the code and says which. No screens back means the app doesn't have it: the canvas is empty and what they typed becomes the first message, answered with
    versions of the flow. `asks` means they wanted more than to see it, so their words are the first message once the
    screens are drawn. A folder with no code (`hasCode`) skips that request. A flow is named by the agent (`title`).
  - *One look for all flows* (`AppLook`, `inLook`, `begin` in `drawings.ts`): a new flow starts with the stylesheet and frame of the one last
    worked on. Only while nothing of the app is in the code may a version carry its own `look`, so versions of a new app can differ in
    look too; building one makes its look the app's. There is no Now to flip to then, and nothing is marked new.
  - *Another flow from the conversation* (`another` on the reply): the agent can start one, or name one there is, and the page links to
    it under the reply. It never moves the person there. Joining flows where they share a screen was left out for now.
  - *Where the screens go* (`layoutFlow` in `ux-layout.ts`; its own layout, code only, a few ms): left to right. A column
    is the most steps it takes to get to a screen (`columnsOf`, loops broken walking the main way first), so every arrow
    points right but one that goes back, which is dotted. The main way is the top row; each other way is whole on one row
    under it, near where it leaves (`rowsOf`), one that rejoins nearest; a way in before the main one's start is on its
    line. The screens stand on a grid, so an arrow has only a few paths between the columns and rows, and takes the one
    that costs least (words on a screen or on other words, running along another arrow, crossings, length). It began as
    the journey layout with ways hung below the main path: ways in came out under what they lead to, and tall phones made
    it mostly holes. It is not fitted to the window: it opens on the whole flow, however small (opening on its first
    screens, big enough to read, was tried: people want the overview first), and is then moved along (two fingers move it,
    a pinch zooms, Zoom to the start and See all go between the two). An open screen has the ones before it on its left and where
    it leads on its right (`beside`).
  - *The conversation* (`ux-chat.tsx`; `message` and `run` in `server/src/ux.ts`, `chatPrompt` in `ux-prompts.ts`): always
    open beside the canvas, in place of the box on a screen that only took changes and the list of them (the point of
    the page is to find out what they mean, which takes back and forth). A message goes with what is open, what they
    clicked and which version is on show, and is one request to the same agent session. Whether to answer, draw or
    change the code is the agent's judgement, as in a terminal: the prompt says what it has (the code, the canvas) and
    what each part of the output is, never when to use which, and no code sorts messages. Don't add rules for it. The
    code only sees what came back: files written give the turn an Undo and bring the flow and drawings up to date. Said
    while it works, a message goes in after its current step; unheard, it is the next turn.
  - *Pictures they attach* (`images.ts`; `images` on a message and on starting a flow; `attach.tsx` and `use-attach.tsx`): pasted, dropped
    anywhere on the page or picked, held by the page until the message is sent, then kept in `.evoke/images/` under a name made
    from their bytes. The agent gets the path and opens it; a drawing shows one with `repo:` like any picture in the project.
    Whether one is to go by or to put on a screen is in their words, and the agent's to tell: no code asks. The app gets its
    own copy when a screen with one is built. The chat and the box on the canvas share what is attached.
  - *No limit on how many screens* a flow or a version has: the agent draws as many as it takes, and as
    few as one (an empty project's version of the flow can be a single screen, with no arrows).
  - *From nothing* (`empty` in `chatPrompt`, `DESIGN` in `drawing-prompts.ts`): no mode and no steps of its own. The prompt
    used to say to outline the whole flow and then draw all of it, which settled the structure before there was an idea and
    left no time for the look. Now it says what the canvas can hold (one screen, the few that carry the idea with the rest
    as cards, or all of it; versions that differ in the idea and not only the look), and, only where there is no look to
    go by, what a designer would attend to. How far to go first, and how many ideas, is the agent's judgement.
    So is whether to draw at all: told that something to look at does more than questions, it drew a whole app for someone
    thinking out loud (3 times of 3; now it talks, and still draws straight away when asked to design something).
    It is told that the canvas stays empty until it draws, and that cards take seconds: left out, people looked at nothing
    for over two minutes (85 s of thinking, then several screens written in one go).
  - *Seeing what it drew* (`look.ts`; the tool `evoke_look`, `look` on `AgentRequest`, `see` in `ux.ts`): pictures of any
    drawing, a version's or the app's own, of the very page the person sees, with the Chrome on the machine (none: it is
    told so and goes on). What it writes is markup it never saw, so overlaps and cut-off words went unnoticed. A tool, not
    a step: nothing makes it look, and nothing checks looks.
  - *Versions*: the one way to draw what isn't built (`RawVersion`; `drawVersions`, `builtAs`). They come with the reply, or
    in the middle of the work through the tool `evoke_draw` (`draw` on `AgentRequest`), which is how a change is seen
    before its code is written: the agent's choice now (it was always drawn first, then built, as two requests). They
    take the screen's place, flipped between (`Flip`, `offered` in `ux-state.ts`); Go with this one is only the next
    message. `from` starts from another version, or says which one was built. One can also be of a screen the app
    doesn't have, or of the whole flow (next).
  - *Where a reply points* (`ux-look.ts`, `Looks` in `ux-flow.tsx`, `findPart` in `drawn-parts.ts`): a link in a reply names
    a screen (`box:<id>`) or something on it (`box:<id> "<its words, or a selector>"`), found in the drawing by code: what
    says those words with the least around it, the whole button and not its label; not found, the link is to the screen.
    A link moves the canvas and outlines, and never opens a screen (that takes the flow away, which is what a reply is
    usually about); with a screen open it stays at that level, on Now when the version on show doesn't have the part.
    When a reply comes in the canvas goes to all it links to together, or to the first when they are too far apart to be
    read (`READABLE`); not if they moved the canvas since sending (`moved`). With a screen open nothing but its named
    parts are outlined. Only the agent's own links decide where to look.
  - *Versions of the flow* (`flow.ts`; `flow` on `RawVersion`): the agent sends the flow as it should be (its arrows, and any
    new screens drawn), with the same tool as any version. A new screen can start `from` another new one in it, and
    one whose drawing can't be shown is there without it, not the whole version thrown away. Code compares it with the flow as it is and marks what is
    new, moved or gone (`changeOf`, `shownIn`). What code worked out is told back to the agent (`Drew.shown`). It is stored
    as the difference (`FlowChange`), laid over the current flow each time, so it still fits when the code changes under
    it. The person's own changes (`FlowEdit`: drag a screen, × to take out a screen or an arrow, ↩ to put back,
    pull the → on a screen to another one to connect them) make a version too, "Yours",
    which the agent sees and can draw from; changing one of the agent's starts a "Yours" and leaves the agent's alone.
    Flipped between like a screen's versions, one Go with this one. What is gone is laid out under the new flow, so that
    reads as it would be. Once one is built only the flow as it is now shows, with no Before / After, and the ones it was
    compared with go (they were drawn against a flow that is no more); Undo brings them back. It replaced a plan with its
    own Build button and a What would this break? button: two ways of proposing, one of them only the person's.
  - *Saying something at a place* (`ask-here.tsx`; `place` on a message, `placeIn` in `flow.ts`): + on an arrow or at an
    end of the flow opens a small box there, and so does an arrow pulled into empty space (another way from that screen).
    What is typed is a message like any other, which goes with the place, and what comes of it is the agent's judgement. It
    was a form for adding a screen (its name, what is on it), which had people decide that a screen is the answer before
    saying what they meant. Exact things stay by hand: dragging, connecting, taking out. The same box opens beside screens
    they picked (Shift and a click, or a drag beside them; `picked` on a message, `Asked` in `ux-state.ts`), and the agent
    gets those screens' drawings too. No buttons for what to do with them (merge, delete): saying it covers that. What is
    typed in the box beside the canvas meanwhile is about the same thing. One line at the foot of the flow says so
    (`ux-tips.tsx`), until they have picked some once or closed it. Notes left on the canvas were left out: a second place
    to keep track of, beside the conversation.
  - *Drawn screens* (`core/src/drawing.ts`, `server/src/drawings.ts`, `drawing-prompts.ts`, `drawn.tsx` and `drawn-parts.ts`
    in the viewer): at first only a running Next.js or Vite app could be shown, and anything else (a React Native app, the
    first one it was tried on) got yellow wireframes, which said nothing about how it looks. So the agent draws every
    screen as HTML from the screen's own code, with one stylesheet for the app's look, in the frame people use it in
    (`FRAMES`), whatever it is written in, with nothing to install or run. Kept in `.evoke/drawings/<id>.json`, never
    in the flow's file. Code checks that a drawing is only a drawing (tags, no scripts, no files but the repo's pictures and
    fonts) and looks its words up in the files it was drawn from: what isn't there goes back to the agent once, then is
    named on the page; what the app fills in is marked `data-sample`. How it looks can't be checked, so the page says it
    isn't a screenshot. It is shown in a frame that can't run anything (`sandbox`, and the rules it is served with).
    What comes back with a change says which drawings look different now (`settle`); a file changed elsewhere marks the drawings made from it out of date (`stale`).
  - *Live screens* (`live.ts`): optional, for apps that can be run here (Real screens): real pictures take the drawings'
    place. While a page is open the private copy of the app (Real screens) stays running. The
    project's files are looked over about every second, what was written is brought in, and every screen is pictured
    again, with no model: the way to each screen and its sample data are kept in `.evoke/plans/<id>.json`. Only a
    screen that can't be reached any more is asked about, once for each state of the code. Whatever borrows the running
    copy (`hold`) brings in what was just written first, or a screen just built "doesn't exist" yet.
  - *The flow follows too* (`follow` in `ux.ts`): citations that only moved or got new words are fixed by code
    (`reanchor.ts`); the agent redraws the flow only when that isn't enough, after a version of the flow is built, when the agent says the flow changed (`flow`), or when its
    names or labels quote the words that were clicked.
  - *Undo* (`takeback.ts`) puts back exactly the files a change wrote, refusing when they changed since. Newest first
    where changes share a file. In memory only, and it needs a git repo with a commit. In a folder without one (every new
    project) what was written is still noticed, by looking over its files (`folderState` in `git.ts`), so a build reaches the flow;
    the agent is told there is no Undo yet and offers to set git up.
  - Tests: `test/ux.test.ts` on a small booking app (`test/booking.ts`), with a stand-in agent that really edits its
    files. `npm run preview` opens it with that agent and the real app and browser. `npm run dev-plugin` builds the
    plugin running this checkout, for `claude --plugin-dir`, to try it in a real project.
  - Tried with real Claude Code on the booking app and on a copy of a Next.js chat app with a WebGL graph: 10 screens
    found on one page, 8 pictured (the other two open only from a dot inside the graph). A
    change to a screen took 11 to 17 s, a small Build 24 to 72 s. Not tried: Codex, Windows, Linux.
    New flows (2026-12-29): something the sample app doesn't have, 8 screens in its look in 103 s; a phone app from nothing, 10
    screens in 215 s, another look for 3 of them in 103 s, then built as a plain web page, its code in about 5 minutes.
    Drawn screens were tried on copies of an Expo app and of its older SwiftUI version, neither installed or running:
    the first screens after about 2 minutes, all of them after about 4. From the command line, a page of 9 or 10
    screens with one change or build came to $9 to $11 by the SDK's own count. Beside the SwiftUI app in a simulator, layout, sizes and
    colours matched; what differs is the made-up content. A change was drawn in 16 to 33 s and built within about a
    minute; a new screen was built in under 2 and compiled. Not tried: Flutter, Android, desktop.
    The conversation was tried with real Claude Code on that Expo app: "why does this have two buttons…?" was answered
    in 10 s and changed nothing; "it still feels cold, what could it be?" got three drawn versions in 89 s; "this one but
    quieter" a new one in 18 s; Go with this one was built in 41 s, "make this say…" in 7 s. Asked to show a change
    while building, it drew first, and took in what was said meanwhile.
    Versions of the flow were tried with it on the booking app (2026-12-28): "it feels like a lot of steps…" got a reply and
    a version with two screens made one, unasked, in 27 s; "like mine, but with your one page" was drawn from "Yours" in
    26 s, keeping its new screen and arrow; building it took 136 s and the flow another 129 s to catch up; Undo put back the
    code, the flow and "Yours".
    Said at a place (same day): "do people need this step?" got an answer and nothing else, in 18 s; "ask if they are bringing
    a friend" was built, in 44 s; "none of these days work for me", on an arrow pulled out of the times, got a drawn way on
    of two screens and a version of the screen it leaves from, in 39 s.
    About picked screens: "this part drags" on three got them drawn as one, in 31 s; "do these two feel like the same app?"
    got a comparison of the two and a version of one of them, in 99 s.
- **Real screens** (`server/src/pictures.ts`, `real-screens.ts`, `app-plan.ts`, `app-run.ts`, `app-shots.ts`,
  `app-consent.ts`, `viewer/src/pictures.tsx`): the running app's own screens in place of the drawings, on offer where the
  app can be run here (Next.js or Vite, its packages installed). In the same session Claude writes sample replies
  for the requests the app makes and how to reach each screen (`AppPlan`); it draws nothing. Evoke runs the app's
  own dev server on a private copy and takes the pictures with headless Chrome, one browser profile per screen, and puts
  each on its screen as a `capture`, checked like any other. A picture is
  used only if the app ended up at the right address, shows the words Claude said mark that screen (`shows`), and reports
  no error. One round to fix what failed, told what the page showed, logged and asked for without a reply; a right
  screen with some data missing is then used; one still without a picture keeps its drawing.
  It runs the project's code, so the page asks once for each project, and the answer is kept in Evoke's folder
  (`~/.cache/evoke/apps/allowed.json`), never in the project, which could otherwise come with it filled in. The
  copy leaves out secrets, databases and git history; the app gets none of the person's environment, its server's
  `fetch` is answered by Evoke, and it can't connect to anything outside or already running here (`PRELOAD`). On
  a Mac `sandbox-exec` also blocks the network, reading the home folder and writing outside the copy (Turbopack's Rust
  half doesn't go through Node); on Linux and Windows there is only the Node part. Pages that read a database directly
  can't be pictured. In an agent's session the turn lasts until the screens are in (`awaitingScreens` in `channel.ts`).
  Tried on three real apps with a live Claude (2026-12-11): 16 of 19 screens, all 16 the right ones, done 43 to 69 s
  after the flow; the 3 missing read their data off a blockchain. React Cosmos was tried instead and dropped: 146
  packages, a fixture per screen, and no help with data.
- **Hosts** (`server/src/hosts/`): `common.ts` has the tools both agents get (`SHARED_TOOLS`) and `HostAdapter`, what
  an agent's file provides: its settings, its tools, how new work reaches it between turns (`announce`), its own tool
  calls, and what it is told at each point. `channel.ts` makes one adapter per agent and picks one per call from the
  client's name (`hostIdOf` in `host.ts`). The instructions text is one for both, since it is sent before the client is
  known: the shared part in `channel.ts`, then each agent's headed part from its file.
- **Channel** (`channel.ts`, `bridge.ts`, `hosts/claude-code.ts`; `evoke channel`): Evoke as a Claude Code channel, an MCP server over
  stdio that runs the local server with a bridge `Agent`, so the user's own Claude Code session does the model work. A
  request goes to a tool call that is waiting (`evoke_flow` and `evoke_submit` wait for what comes next, so a
  flow is made and drawn in one turn). Between turns Claude keeps an `evoke_listen` call open: Claude Code moves a call
  running past two minutes to the background and wakes the session when it returns, so what is said on the page
  reaches the session without the channel flag. Claude Code drops a call quiet for 30 minutes even while it sends
  progress, so a listening call returns after 25 minutes and Claude starts another; five quiet ones in a row (about two
  hours) and Claude is told to stop until the person asks. After a reply there is no separate call to listen: the
  `evoke_submit` that handed it in waits on in the same way (`rest` in `hosts/claude-code.ts`; `whatNext` in `channel.ts`),
  since each call Claude makes reads the whole conversation again. The same five short questions with real
  Claude Code (2026-12-29): 12 model calls instead of 18, and 17 instead of 22 when each call had moved to the background;
  27 to 39% fewer tokens read again, about 10% cheaper. Non-interactive sessions move calls to the background only with
  `CLAUDE_AUTO_BACKGROUND_TASKS=1` (and `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS`), which is how to test it.
  In Claude Code, only when nothing is listening is a request pushed as a channel message and fetched with `evoke_next`. Output is
  validated with the zod schema behind each output schema (`validatorFor` in `schemas.ts`) and problems go back to
  Claude. The session's own tools are used, so read-only and the secret guard are instructions there, not enforced.
  A session started without `--dangerously-load-development-channels` drops that push without telling anyone, so a
  request nobody picks up says so on the page after 30 s and fails after 5 min (`NOT_PICKED_UP`, `NEVER_PICKED_UP`).
- **Permission prompts on the page** (`hosts/permissions.ts`, `plugin/hooks/`, `viewer/src/permission.tsx`; this is Claude
  Code's, Codex's is below): a build used to sit waiting on a prompt in a terminal nobody was looking at, with the page saying "working". The
  plugin's hooks call two tools on this session's own MCP server (`mcp_tool` hooks; the tools are answered but not
  listed, so Claude never sees them). `PermissionRequest` can allow or deny; the terminal's prompt shows at the same
  time and the first answer wins, so the hook waits (up to 25 min) without blocking anyone. Only while the session has a
  request in hand (`bridge.working`): other prompts are the terminal's alone. Outside auto mode Claude Code also asks
  about Evoke's own tools, every time, and the one for `evoke_listen` came with nothing in hand, so only in the
  terminal, and the next thing said on the page waited on it: once one of them has run (so it was let through), the hook
  allows the rest that only pass work (`PASSES_WORK` in `claude-code.ts`). The page shows what is asked whole, hidden
  characters written out, or (too long, a plan) says to answer in the terminal. Computer use's app prompt
  never reaches that hook; the `permission_prompt` notification does, after 6 s, and says to go to the terminal. A "no"
  in the terminal cancels the hook's call; a "yes" says nothing, so the next step heard (While the agent builds, below)
  clears it. The hooks file isn't `hooks/hooks.json`, so nothing but Claude
  Code's manifest picks it up. The channel's own permission relay was not used: it needs `claude` started with the
  channels flag, which nobody does.
- **While the agent builds** (`hosts/steps.ts`, `hosts/during.ts`, `plugin/hooks/step.mjs`, `stopJob` in
  `server.ts`; `AtWork` in `bridge.ts`): people stay on the page for the whole build. What Evoke needs for that is to
  hear each step the agent takes and to speak to it in between, which both agents' hooks allow: a script runs after each
  batch of steps in Claude Code (`PostToolBatch`), before and after each step in Codex, and when a turn ends, and prints
  what Evoke has to say. It is a script because a hook that calls the MCP server shows an error after every step, in
  every project, when that server isn't running (both agents). It finds Evoke through a file named after the session
  in `~/.cache/evoke/work/` (a port on 127.0.0.1 and a secret), so elsewhere it does nothing. Codex gives its chat's
  id with each call; Claude Code doesn't, so a hook on Evoke's own tools says it (`SESSION_TOOL`).
  - *Saying more*: what is typed meanwhile goes in after the current step (`pass` in `ux.ts`). Unheard when the work is
    done, it gets a turn of its own.
  - *Stop* (`…/stop`): the agent is told after its step, and refused (Codex) or cut off (Claude Code, `continue: false`)
    if it goes on. What was changed stays. If it can't be told within 20 s the page says it may still finish its step.
  - *It stopped*: a turn that ends without handing in is reminded once (`Stop` hook), then the page says so, with the last
    thing it said; interrupts and API errors are said too. Codex says nothing at its usage limit, so after 2 minutes
    without a step the page says it may have stopped. *Try again* (`…/again`) is for finding a
    flow's screens; anything else is said again.
  - *Its questions*: Claude's `AskUserQuestion` is answered through its permission hook; Codex gets
    `evoke_question`, since its own question tool is off outside plan mode (when on, its hook brings it to the page).
    They show where Allow shows (`questions.tsx`), in auto mode too. With no page open, Codex asks in its own window.
  Checked with Claude Code 2.1.345 and both Codex versions below. Claude Code's usage-limit error is from its docs only,
  and no hook was run on Windows.
- **Permission prompts from Codex** (`hosts/codex-permissions.ts`, `plugin/hooks/codex.json`): Codex waits for its
  `PermissionRequest` hook before it shows its own prompt, so whatever waits on the page holds Codex up. People work on the
  page first, so the page asks first, but only what they can see there: exactly one request must be in hand for the hook's
  chat and turn (`takenBy` in `codex.ts`, from the `_meta` of the call it was handed over in: it moves to a later turn only
  when handed to the same chat again, and never to another chat), Codex's auto review must be off there
  (`auto_review_enabled` in the same `_meta`: with it on, Codex decides by itself, but runs the hook first), and a tab must be open on the flow that asks (`showing`
  in `server.ts`). Otherwise it returns `{}` at once and Codex asks itself; later it does so when the person presses
  Answer in Codex (`handTo` on `Asking`, so the page never asks which agent it is), the tab has been gone 3 s or out of
  view for 1 min (the page says over its WebSocket every 5 s that it is in view), or after 5 min. The bar says where it
  happens and the most that allowing it can mean (`where`, `scope`), since the hook doesn't say what access goes with it.
  A tool or payload it doesn't know, or too much to show, is left to Codex. Long text scrolls in the bar, and Allow works
  from the start: waiting for a scroll to the end was tried and dropped as a chore. How a prompt ends in Codex can't be
  seen from here, so the page only adds a line that Codex asked. Esc in
  Codex cancels the call, which clears the page. The hook sees commands, patches and MCP tools; not direct network grants. Codex stops at the shorter of the hook's `timeout` and the server's `tool_timeout_sec` (60 s by
  default), so `.codex-mcp.json` raises that; `tool_input` arrives as an object; and naming a field the event lacks
  (`${agent_id}`) fails the hook. Codex runs a plugin's hook only once the person trusts it, and any change to the
  plugin, the version alone included, asks for that again. Checked with the real CLI (0.173.0) and the one in the
  desktop app (0.176.0-alpha.10) and a scripted model.
- **What it is on** (`hosts/now.ts`, `now-line.tsx`): while an agent works for the page, the conversation shows
  its latest words between steps (read by `plugin/hooks/step.mjs` from the end of its conversation file: Claude Code's
  `assistant` entries, Codex's assistant messages, which it marks `commentary`; neither promises the format, so anything
  unexpected means no words; not a line that leads straight into one of Evoke's own tools, like Codex's "I'll pick
  up the request from the page", nor anything from before the person's latest message or on show when the work arrived) and what has run for 10 s or more, with how long: a command (Claude Code's own description
  of it; Codex gives none, so its command), a helper (named by the Agent call's description), or what it left running
  when its turn ended (Claude Code lists those at Stop; the list empties once they finish). Nothing is asked of the agent:
  a tool to report through would cost a round trip each time, and during a long command it can't call anything anyway.
  Claude Code's hooks for this (before and after each tool, subagent start and stop) run async, so they never hold it
  up, and can arrive out of order: the tracker remembers calls already over, and the batch's end closes them too.
  Codex's run on the hooks it already had. Checked with real Claude Code 2.1.346, the Codex CLI 0.173.0 and the app's
  0.177.3 (a scripted model; a command Codex polls later gets its after hook when it really ends); Codex's subagent hooks
  only from its docs, since a scripted model gets no `spawn_agent`.
- **Codex** (`hosts/codex.ts`, `hosts/codex-queue.ts`): Codex identifies itself as `codex-mcp-client`. The skill passes the
  project path and the chat's ID from `printenv CODEX_THREAD_ID` to `evoke_flow`. That chat is then paired: what is said on
  the page is queued in it as a ticket, which Codex takes with `evoke_next`. Pairing later updates open pages over their
  WebSockets; opening a flow from another chat on the same connection sends what is said there from then on. A chat is paired
  only if its Codex is 0.149.0 or later (`QUEUE_SINCE`, read from the version it gives when it connects: an older chat leaves
  a queued turn waiting forever) and a CLI with `codex queue` is found (the Codex that started Evoke, found through its
  parent processes, else PATH's, else the ChatGPT app's on macOS; on Windows, each from `where.exe codex`, and since Node
  runs no `.cmd`, npm's `codex.cmd` as the `codex.js` it starts, through Node: `windowsCommand`). Without pairing, the page
  says to talk in the chat, and why when they can change it (`whyChat`). Either way, what is said in the chat goes to the page
  with `evoke_say`: to the flow in the URL it gives, else the one opened last. Codex has no background listening call.
  Tool waits return within 40 s, and requests over 28k characters come in parts through `evoke_more`.
  `scripts/test-codex-queue.mjs` tries the queue with a real CLI. The page with Codex hasn't been tried by a person.
- **Fix** (`fixes.ts`): where Claude can only read (the CLI), it proposes a change (`DESIGN_FIX_SCHEMA`); `proposeFix` records
  file hashes and `applyFix` writes only if they still match.
- **Serve** (`server.ts`, `store.ts`): flows persist as `<repo>/.evoke/flows/<id>.json` with their conversation and
  versions (the routes still say `/api/maps`). While this was called illuminate they were in `.illuminate/maps`, beside maps of code; the first time
  Evoke opens a project it copies the flows over with their drawings and pictures (`bringOver`) and leaves the old files. Jobs and
  Undo data are in memory only. Binds 127.0.0.1, requires a token, checks Host and Origin; the viewer gets progress over the
  WebSocket. Open WebSockets also count as open tabs: with `autoStop` (the CLI and the channel set it; the channel after 5 s)
  the server stops itself once none are open and no job is running, and `POST /api/stop` is the page's Stop button.
  While the agent works, the server notes which files have been written since (`treeState` and `writtenBetween` in `git.ts`:
  file names, sizes and times, never contents; secrets, `.evoke/` and what editors write on their own left out,
  `isEditorWritten`; agents don't report their edits) and tells the page (`building` event). Tabs learn it stopped from
  WebSocket close code 4000 (`STOPPED_CLOSE_CODE`), so every page must keep one open; they then try `window.close()` (browsers
  allow it only for a tab with one page of history) and otherwise say Evoke stopped. In the channel, a stopped page
  server ends any listening call (Claude is told not to listen again until asked), and the MCP server stays connected so the
  next Evoke call starts a new page server.
- **Tests**: `careAgent`, `copyCareApp` and `makeCareFlow` (a flow made and drawn through an agent's tools) in
  `packages/server/test/helpers.ts`; `bookingAgent` in `test/booking.ts` really edits its files. Follow these rather than
  mocking the SDK.
