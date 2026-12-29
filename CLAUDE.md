# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## illuminate-ux

Working on how an app looks and flows, on its own screens, with Claude Code beside them. Read `README.md`, then "The design
page" below. It is its own project (github.com/johnz4021/illuminate-ux, public) that grew out of illuminate
(github.com/johnz4021/illuminate: checked maps of how code works), and still has all of it: most of this file is about the maps,
which the design page is built on. Private notes (named in `.gitignore`) stay out of git.

## Rules

- **The model writes, the code decides.** Nothing reaches the screen without passing `check()` in `@illuminate/core`. A
  model never sets a claim's status; the checker computes it from the repo every time.
- **One checker, every call site.** Publishing a map, every answer, reopening a saved map, and after a fix all call the
  same `check()`. Don't fork its logic.
- **"Nothing does X" is a claim too.** Absences carry the search that proves them, and the checker reruns it.
- **A proposal is not a claim, and the map says which is which.** A box or arrow may carry `proposed` (add, change,
  remove). The checker computes where each stands from the repo (`pending` or `done`), the same way it computes every
  status; a proposed addition is the only thing on a map that cites no code, and it must connect to a box that exists.
- **What changed is computed, not claimed.** On a map of a change (`since`), the checker compares the code with that
  commit and marks what is new or different itself. The map only says which boxes and arrows were `removed`, since
  those cite code that is no longer there, and the checker confirms each against the old version.
- **Say what the check proves, and no more.** It proves every part is real code, not that the map is the whole story:
  the top bar says "Every part is in the code", and a gap shows the search behind it and how many files it covered.
- **The map format is the one-way door.** Change `packages/core/src/format.ts` deliberately, with tests. Everything
  else (generator, viewer, explainer) is replaceable behind it.
- **Read-only unless approved.** Illuminate writes to a target repo only under `.illuminate/`, and edits product code only
  after the user approves a fix previewed on the map. (On the design page, asking for a change
  on a screen, or pressing Build, is the approval; each has an Undo.) Claude never edits: it proposes, and `applyFix` writes exactly
  the approved change, refusing if the files changed since. Only one agent edits at a time.
- **All model calls go through one `Agent`** (`packages/server/src/agent.ts`): read-only tools, the secret guard,
  structured output. Tests inject a scripted `Agent`; `npm test` never calls a model.
- **Never read secrets.** `.env*`, keys and similar files are refused by `createRepoReader` and left out of searches.
  Paths in maps must stay inside the repo.
- **No model calls in `@illuminate/facts` or the checker.** They must be deterministic and fast.
- **Plain English in anything a person reads.** Jargon belongs in the code tab and in engineering detail.
- TypeScript strict, with `noUncheckedIndexedAccess`. Vitest. Pin dependency versions exactly.
- **Don't guess Agent SDK or Claude Code APIs** (channels, MCP Apps, hooks). Check the docs first.
- **Each agent's behaviour lives in its own file.** What differs between Claude Code and Codex (how work reaches the
  agent between turns, its tools, what it is told) is in `packages/server/src/hosts/` (`claude-code.ts`, `codex.ts`),
  and only `host.ts` tells them apart. `channel.ts` and the viewer never ask which agent is connected: the channel asks
  its host adapter, and the page is told what it needs (`asks`, `sharesSelection`). `test/hosts.test.ts` checks this.

## Commands

```
npm i
npm test             # every package, no model calls
npm run typecheck
npm run build        # viewer bundle (the server serves packages/viewer/dist)
npm run preview      # whole app with a scripted Claude, on a copy of the care-app fixture
npm run preview:ux   # the design page with a scripted Claude, on a copy of a small booking app that really runs
npm run dev-plugin   # the Claude Code plugin running this checkout, for `claude --plugin-dir`
npm run illume -- "<question>" --repo <dir>   # the real thing (uses Claude)
npm run illume -- check <map-id> --repo <dir> # re-check a saved map (exit 1 if a claim fails)

npm test -w @illuminate/core -- test/check.test.ts      # one file
npm test -w @illuminate/server -- -t "<test name>"      # one test by name
npm run dev -w @illuminate/viewer   # Vite on :5317, proxies /api and /ws to a server on ILLUMINATE_SERVER_PORT (4317)
```

- No build step for the TS packages: every `package.json` points `main` at `src/index.ts`, and `bin/illuminate.mjs`
  runs the CLI through tsx. Only the viewer is built, so rebuild it after viewer changes before `npm run illume`
  (`preview` rebuilds for you).
- Vitest only picks up `test/*.test.ts` (not nested). Fixture directories are excluded from each `tsconfig`.

## Context

- Packages: `facts` (deterministic code facts) → `core` (format, checker, map edits, safe repo reads) → `server`
  (maker, explainer, fixes, HTTP/WebSocket server, CLI) → `viewer` (React Flow + ELK). The viewer imports server and
  core types only (`import type`), never their runtime code.
- The skills are `plugin/skills/ux/SKILL.md` and `plugin/skills/illuminate/SKILL.md`. The Claude Code plugin is `plugin/`, still
  called `illuminate` (its tools' names, the hooks and `/illuminate:ux` go by that), listed by
  `.claude-plugin/marketplace.json` as the marketplace `illuminate-ux`. Codex's manifests are kept in step but haven't been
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
  download link in `plugin/.claude-plugin/plugin.json`, `plugin/.codex-mcp.json`, README.md, INSTALL.md and the illuminate skill's step 5
  (`test/updates.test.ts` checks they agree); `npm run release`, `cd release && npm pack`, `gh release create v<version>
  illuminate-ux-<version>.tgz`; then push. The release comes before the push: the plugin comes from the repo, its server
  from the release. The npm update check is off (`ILLUMINATE_NO_UPDATE_CHECK` in the plugin): npm's versions are the
  original illuminate's.
- `@illuminate/facts` was carried over from the hackathon harness (`../Speedhacks-project/packages/core`) with its tests.
  The harness is a separate project; don't import from it or edit it from here.
- Test fixtures: `packages/facts/test/{alias-repo,fixture-py,fixture-go}` and `packages/core/test/fixtures/care-app`
  (planted missing listener). Its `.env` holds a fake key for the secret-refusal tests.

## How the pieces fit

- **Scan** (`facts/src/scan.ts`): in a git repo `listRepoFiles` is what git tracks or would track, so nothing a
  `.gitignore` names (virtual environments, build output) is read; elsewhere it walks the folder. The head start leaves
  tests and fixtures out, and in a repo with more than 150 files of functions it drops the function list: illuminate
  doesn't try to out-search Claude, it only tries not to get in the way.
- **Make** (`server/src/maker.ts`): `headStart` (a `@illuminate/facts` scan, `hints.ts`) seeds the prompt, including every
  function name by file exactly as the checker knows it (`symbolIndex`) → `Agent` returns JSON against `MAP_SCHEMA` →
  `parseMap` → `check`. Unconfirmed claims get up to two repair rounds on the same session that return only changes
  (`MAP_PATCH_SCHEMA`, applied with `patchMap` in `core/src/edit.ts`), since writing the map is most of a map's time;
  a draft that can't be read at all is re-sent whole. The best-checked map wins. Prompts live in `prompts.ts`, output
  schemas in `schemas.ts`.
- **Symbol names** (`facts/src/facts/extract.ts`): functions inside functions are `outer.inner`, methods of an object a
  factory returns are `factory.member`; calls made in them belong to them (the checker's `within` treats `outer.inner`
  as part of `outer`, so maps citing the outer function still check).
- **Ask** (`explainer.ts`): one request per follow-up (`answerPrompt` in `prompts.ts`). Claude gets the map, what the
  checker found, the code around its citations (`citedExcerpts`, plain code), the conversation and the repo's other
  maps, with read-only tools. It is told to reply as it would in the person's terminal, and nothing more about the reply's
  shape (no rule to ask or offer: that is its own judgement), and that the map is a whiteboard it can draw on (`ANSWER_VOICE`): a role line ("you answer
  questions about a code map") and rules for the reply's shape made replies read like reports, and in a replay of a
  real conversation the plain voice asked or offered in 5 turns of 6 (2 before) and a blind grader preferred it 4–0.
  The drawing rules and the box budget stay: the same lean approach for making maps grew them by half and read worse
  (20–0), so `makerPrompt` keeps its rules. Code it hasn't seen it reads (the old map-first two steps answered vaguely
  from the map when they should have looked). A fresh session each time: the prompt
  carries the conversation. The answer always comes (`concept`); anything else is an optional extra beside it, in any
  combination: `add` (more drawn on this map, via `addToMap` in `core/src/edit.ts`, written to the same box and arrow
  rules as the map, `DRAWING_RULES` in `prompts.ts`, with a budget of a few boxes; more detail on anything already on
  the map is drawn here, never a new map), `ways`, `propose`, `fix`, `screens`, `notes`, `split` (a box drawn as its kinds,
  see Kinds of a box), and `suggest`, a map of its own
  (a different part of the app, or the whole inside of a box or area). Code decides what of it is shown: additions that
  don't pass `check` are dropped, not shown as unconfirmed; a suggestion naming a box or area the code finds `openable`
  becomes Go inside (`inside`, `insideArea`; see Inside a box), one naming a box or area too small is left out, and any
  other becomes an `offer` of a new map (or of a saved one that covers it, only while that map is still current: it
  checks clean and no file it cites changed since its commit, uncommitted work included, `stillCurrent` in `fresh.ts`;
  otherwise the same suggestion is offered as a new map), linked back through `meta.parent` when taken
  up (the boxes on this map it touches, `near`, from Claude, else the selection, else the one box the answer focuses
  on, are saved with it). Maps next to each other, not inside: any map made from another (a suggestion,
  "make a new map of…", New map while on a map) shows "Came from" on its canvas's left edge, and a map shows every map
  made from it on its right edge (`grown` in `insides`), named by the suggestion's `title`, at a size that reads at any
  zoom, styled like an inside map's edge chips (`RelatedEdges` in `submap-view.tsx`); pointing at one lights the boxes it
  starts from (`near`); a long list scrolls in place. In Codex's chat the person takes a suggestion up by asking, and
  the map Codex then starts for that exact question is taken up as the suggestion (the server's `startMap`), so it is
  linked the same way. An on-canvas doorway off the box was tried first: it shrank with the map and was missed. Going
  between them slides sideways (`goBeside` in `app.tsx`, the direction passed in sessionStorage), where an inside zooms. No
  suggestion is shown when the reply already drew on the map. Claude picks the suggestion's `kind` of map (flow, journey,
  timeline), and the person's own words win, read by code (`kinds.ts`: a kind they name, or asking for a new map, which
  then always gets one, even with something selected). People aren't asked to choose a kind (testers wouldn't know the
  words): the reply says in plain words what will be drawn, and they steer it by asking. The suggestion shows as one
  button under the reply (`SuggestLine` in `panel.tsx`), named by Claude's few-word `title` (or the question cut short):
  Open the saved map that covers it, else + New map; Claude is told not to point to other maps in its text, since the
  button does. Go inside is one button too, in the bubble and under a reply (`InsideCard`). Claude Code doesn't report what Claude read, so the answer
  says (`readCode`), only to label the reply "From the map" or "Looked in the code". The page times each job from when the server
  started it (`startedAt`, so a reload keeps counting: "Claude Code is working · 12s"), and each reply keeps how long it
  took (`ms`), shown after that label. Answers saved before this have an
  offer and no `concept`: they show the old card, with an answer in words (`wordsOnly`) as its other choice. An answer
  can draw a way through what is already on the map (a role, a case, an error path): new boxes carry its `branch`, and
  boxes and arrows already there are named in the answer's `ways`, kept on the answer and drawn only while its layer is
  shown (`visibleMap` in `state.ts`), never written into the map.
- **Viewer layout**: the top bar only says which map this is (switcher, New map, Stop) and, in words, whether it still
  matches the code ("✓ Every part is in the code", or "6 parts of this map don't match the code"), with proposals
  counted apart ("2 of 3 proposed changes done"). The dock along
  the bottom (`dock.tsx`) starts the walkthrough, and holds the question box while the conversation is closed; zoom is
  the wheel or trackpad. The walkthrough runs in a bubble on the map (`tour.tsx`), its text and buttons together; the
  panel steps aside meanwhile (unless it has an error or Claude's progress) and the camera leaves room for the bubble.
  The Conversation button still shows then: it opens the panel beside the walkthrough (`peek` in `state.ts`) without
  ending it, and the stop is fitted into the narrower map; "Show on the map" on a reply is what ends the walkthrough.
  "Ask about this step" puts the stop in the question box as a chip (removable, like a selection); a question asked with it
  starts with the step's name for Claude (`step.ts`), and the conversation shows that under the question instead.
- **Conversation** (`panel.tsx`): the panel is the conversation on a map. Each turn is the question, then the reply
  (Markdown in Claude's own voice: the map does the drawing, and boxes carry their code), then what came with it: a
  fix, the offer of a new map, or what it added (hideable). A reply can link its words to the map, `[words](box:<id>)` (`map-ref.tsx`): a chip that outlines that part while pointed at and goes to it when clicked; a chip for something the reply itself drew says "new", and the line under the reply names each new box as a chip too, so a box the text didn't name is still tied to it. Claude is told what links do and to link what is worth looking at and whatever it drew, not when it must (Codex's chat gets the plain words, `plainRefs`). A walk through the reply sentence by sentence, with the panel stepped aside, was tried and dropped: it repeated what the panel had just said. The reply lit on the map is drawn dark; "Show on the map"
  relights an earlier one. While it's open the question box sits at its bottom (one box, never two). It opens for an
  answer, Claude's progress or an error; closed, a button in the bottom-right corner reopens it (`history.tsx`).
  It follows the newest turn (`follow.ts`): its start sits at the top, and stays there while code under replies loads,
  until the person scrolls; a Latest button brings it back when the newest turn is out of view.
  A selected box or arrow is described in a bubble beside it on the map (`bubble.tsx`, which places it in screen space
  on the side with room, keeps it above the dock, and moves the camera once if the box or bubble wouldn't fit; a grip
  on its far bottom corner resizes it, remembered in localStorage), never
  in the panel; during the walkthrough it takes the place of the walkthrough bubble until it's closed. Drag its
  left edge to resize it (`resize.tsx`, kept in localStorage); when the map area changes width, the camera keeps its
  middle in the middle. Claude gets the last six turns (`conversationSoFar` in `prompts.ts`) with every question.
  Whatever Claude writes as prose (replies, box explanations, walkthrough stops, fix summaries) is shown as Markdown
  through `markdown.tsx`: a small subset, built as React elements, never HTML strings; links open only for http(s).
  Step boxes are `NODE_W`×`NODE_H` in `layout.ts`, which must match `.step` in `styles.css`.
- **Viewer navigation** (`viewer/src/nav.ts`): moving between maps and home is in-page (`history.pushState`), and
  in-app `<a href>` clicks are taken over, so the page never reloads. A download (`download` attribute, or a `blob:`
  link, which has the page's origin too) is left to the browser, and the export's download link is never put on the
  page: taken over, it sent Export to the home page.
- **The walkthrough starts by itself** (`startsTour` in `viewer/src/toured.ts`): testers missed it and read the map
  alone, which is harder, and a one-time pointer to it didn't fix that. So it starts the first time a map opens in
  this browser (on no map whose walkthrough was taken here, kept in localStorage, `illuminate-toured`), never on
  reopening, switching maps or arriving through a box's inside. Its first stop answers the question, so the bubble
  calls it "Overview" and numbers the stops after it from 1 (`tour.tsx`). It isn't onboarding: it is each map's own
  reading order.
- **First-time hints** (`viewer/src/hint.tsx`): a small dark bubble points at a control once, ever (kept in
  localStorage, `illuminate-hints-seen`; it counts as seen as soon as it shows, and on that map stays until the
  control is used or the bubble closed). At most one at a time: when someone leaves a walkthrough that started by
  itself, one says the dock is where to take it again; the first map with versions (a change or a proposal, one hint
  for both) points at its switch once that hint is put away (MapScreen decides the order, `hintable` on MapGraph). No
  tours, no other onboarding.
- **An empty `/illuminate`** (the skill): Claude glances at the repo (git status and log, the README, saved maps) and
  asks what to map with up to four questions for this repo (AskUserQuestion in Claude Code, a short list in Codex),
  uncommitted changes first, before calling `illuminate_map`.
- **Arrow label words** (the `label` rule in `MAP_RULES`): an arrow reads as a sentence, "<from box> <label> <to box>",
  so a label says who does the next step when it isn't the box the arrow leaves ("then Alice claims", not "claims with
  secret" after a box about Bob).
- **An arrow is a handoff, not an order** (`DRAWING_RULES`, and `then` in `EVIDENCE_RULES`): an arrow means the box it
  leaves hands its result to the next, or starts it; running after it is not an arrow. Steps run from a list (or called
  in a row) are drawn from what each works from, so two that each read only the input sit side by side and both feed
  what uses them. A tester's search API (tags and a small model, both read the request, both feed ranking) was drawn
  as tags → model → ranking, and passed the check: a `then` arrow is confirmed by its cited line alone. On a stand-in
  repo run from a stage list, 3 of 3 maps chained them before this rule, 0 of 5 after.
- **Every way in, and wrappers** (`MAP_RULES`): when what they ask about can happen more than one way, Claude draws each
  way to where they meet. A wrapper gets no box of its own: it folds into the box it serves (like any step that hands
  on), and when it fills in or changes what it passes (the owner, a mode), that box's explanation says so and cites
  the wrapper's line, so its code opens with the box. Both are Claude's judgement, not checked.
- **Export** (`viewer/src/export.ts`, `export-menu.tsx`): the top bar's Export button saves the map as a picture for
  documentation: SVG or PNG (drawn from the SVG at 2×, through a `data:` URL since the page's CSP allows only those
  images), light or dark, transparent background, named after the map. It is drawn from the same layout and arrow
  paths as the page (`layoutMap`, `linkGeometry`, `placeLabels`), as the map is (what answers added included). A
  label with no room becomes a number on its arrow, listed under the picture with the arrow's two boxes; a key says
  what dotted, red dashed, purple dashed and `?` mean when the map has them; "Add each box's explanation" lists every
  box's `explain`. Ways through keep their colours (boxes, arrows, labels, and proposals on a way dashed in its colour)
  with a "Ways through" key. A journey keeps its look: screens as cards, actions as pills, choices as diamonds, stage
  names over the first box of each stage, and no code. Wireframes are left out: at documentation size they shrink past
  reading, and they are HTML. The footer says what the check proved, like the top bar ("every part is in the code", or
  how many didn't match), and when. Nothing leaves the machine: the browser saves the file. On a map with versions
  (Before / After / Both on a map of a change; Now / With the change / each option / Both on a proposal), the menu
  has a Version row set to the one on show (MapGraph reports it with `onVersion`), the picture draws that version
  (faint outlines for what isn't in it, change colours and badges, proposals' looks), says which it is under the
  picture, and the file name says it too. Which version shows what lives in `viewer/src/views.ts` (`marksIn`), used
  by the page and the export alike.
- **Choosing the layout** (`chooseLayout` and `layoutRouted` in `viewer/src/layout.ts`, `viewer/src/score.ts`,
  `viewer/src/paths.ts`): an area map is laid out three ways and drawn with the one that scores best. The candidates:
  `columns` (`layoutColumns`: each area's steps in columns, areas left to right, rings for loops; the arrows are
  curves drawn between box sides afterwards) and `routed-down` / `routed-right` (`layoutRouted`: one ELK pass with the
  areas as containers, arrows routed around boxes in straight runs, each with its own spot on its box, labels on their
  arrows with room made for them, ways in first). `score.ts` measures each the way the map draws it (the same
  `linkGeometry` and `placeLabels` the map uses): arrows under a box, arrows on top of each other, hidden labels,
  labels on boxes, crossings, long detours, and how much the map shrinks to fit a laptop's map area (1400×620), costing
  much more past 0.6 (`READABLE`), where its words can no longer be read; lower wins, ties go to the earlier candidate. A long map (one none of the three fits on a laptop without shrinking) gets a
  fourth, `chapters` (`viewer/src/chapters.ts`): the left-to-right layout's areas wrapped onto rows like lines of text,
  breaking only between areas, each row laid out by ELK on its own; the arrows between rows are routed there in
  straight runs around boxes and area titles, each with its own spot and lane (`routeAround`). It is scored like the
  rest, so it is drawn only when it reads better; nothing to click, the map is all there. All code, no model: the same
  map always gets the same layout, in ~110 ms (median; ~0.9 s for the biggest). With answer additions, the choice is made on the map as first drawn and the
  additions are fitted onto it (Layers), so it never changes. Routed points are cleaned up: ends snapped onto their
  box's side, steps under 10 px lined up, sub-pixel differences treated as straight (`cornered` would draw them as
  turns). Journeys and timelines lay themselves out as before. `layout.chosen` says which won and how each scored.
- **Gaps between areas** (`gapLabel` in `viewer/src/layout.ts`; the columns layout): the area layout tells ELK the widest label on the
  arrows between each pair of areas, so a gap with a long label widens to fit it (with a margin each side) and the rest
  stay at 120px. ELK counts a label only when it has text, and leaves 120px on both sides of it, hence the arithmetic.
- **Loops** (`loopsBack` and `loopCycle` in `viewer/src/layout.ts`): an arrow that goes back to an earlier step (by
  `timeColumns`: to a box that comes no later than its own) closes a loop. It is always dotted. On a routed layout it
  takes its route like any arrow; on the columns layout (`paths.ts` decides, for the map and the scorer alike) it is a round
  half-ellipse over two boxes in a row (or out to the right of two boxes in a column), not a straight arrow; with its
  ends a row and a column apart, an arc would drop behind the boxes between them, so it keeps its usual path, dotted. A loop of 3
  to 8 boxes in one or two areas is laid out as a ring instead (`ringsOf`: its boxes in facing columns either side of
  the gap between its areas, bowed out), and its arrows keep their usual paths, dotted where they go back. Two boxes
  going back and forth stay as they are. Of a ring's two areas, the one first in the flow goes on the left; a first
  ELK run with stand-in sizes (area order depends only on the arrows) says whether the layout would put them so anyway,
  and only if not is the arrow back left out of it, since leaving arrows out can reorder other areas. A ring stays
  one when an answer adds to the map. Selecting a loop
  arrow lights the whole round trip, and its bubble names the steps. Found by code, so the format is unchanged;
  journeys and timelines route their own arrows.
- **Pointing** (`pointAt` in `graph.tsx`): after a 150ms pause, pointing at a box or an arrow lights just that box or
  arrow; pointing at any arrow of a loop lights the whole round trip. Nothing dims, and whatever else is lit (an
  answer's path, a walkthrough stop) stays as it is. It's a `pointed` class put straight on the elements, not React
  state: changing the arrows React Flow draws rebuilds all of them, and an arrow rebuilt under the cursor makes the
  cursor blink.
- **Arrow labels** (`viewer/src/labels.ts`): once a layout is drawn, each label is checked against the boxes and the
  labels placed before it, and slides along its own arrow to the first clear spot; with none it becomes a small "⋯" pill
  (kept off boxes and other labels where it fits) that shows its words when pointed at or when the arrow is selected. A missing connection's label is placed first and never becomes a dot; area titles
  are avoided when possible. Arrows sit under boxes (`zIndexMode="manual"`: areas 0, arrows 1, boxes 3), so a line
  can pass under a box but never across its words.
- **Layers** (viewer): what each answer added (`answer.added`, and the ways it drew, `answer.ways`) can be hidden. The layout puts the original map down
  first and fits additions around it (rows below in existing areas, new areas to the right), so known boxes never move.
  On a routed layout the arrows it had keep their routes (moved down with their areas when both ends moved alike;
  otherwise drawn as curves), and the new arrows are curves.
- **Hosts** (`server/src/hosts/`): `common.ts` has the tools both agents get (`SHARED_TOOLS`) and `HostAdapter`, what
  an agent's file provides: its settings, its tools, how new work reaches it between turns (`announce`), its own tool
  calls, and what it is told at each point. `channel.ts` makes one adapter per agent and picks one per call from the
  client's name (`hostIdOf` in `host.ts`). The instructions text is one for both, since it is sent before the client is
  known: the shared part in `channel.ts`, then each agent's headed part from its file.
- **Channel** (`channel.ts`, `bridge.ts`, `hosts/claude-code.ts`; `illume channel`): illuminate as a Claude Code channel, an MCP server over
  stdio that runs the local server with a bridge `Agent`, so the user's own Claude Code session does the model work. A
  request goes to a tool call that is waiting (`illuminate_map` and `illuminate_submit` wait for what comes next, so a
  map is made in one turn). Between turns Claude keeps an `illuminate_listen` call open: Claude Code moves a call
  running past two minutes to the background and wakes the session when it returns, so questions asked on the map
  reach the session without the channel flag. Claude Code drops a call quiet for 30 minutes even while it sends
  progress, so a listening call returns after 25 minutes and Claude starts another; five quiet ones in a row (about two
  hours) and Claude is told to stop until the person asks. After an answer there is no separate call to listen: the
  `illuminate_submit` that handed it in waits on in the same way (`rest` in `hosts/claude-code.ts`; `whatNext` in `channel.ts`),
  since each call Claude makes reads the whole conversation again. The same five short questions on the design page with real
  Claude Code (2026-12-29): 12 model calls instead of 18, and 17 instead of 22 when each call had moved to the background;
  27 to 39% fewer tokens read again, about 10% cheaper. Non-interactive sessions move calls to the background only with
  `CLAUDE_AUTO_BACKGROUND_TASKS=1` (and `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS`), which is how to test it.
  In Claude Code, only when nothing is listening is a request pushed as a channel message and fetched with `illuminate_next`. Output is
  validated with the zod schema behind each output schema (`validatorFor` in `schemas.ts`) and problems go back to
  Claude. The session's own tools are used, so read-only and the secret guard are instructions there, not enforced.
  A session started without `--dangerously-load-development-channels` drops that push without telling anyone, so a
  request nobody picks up says so on the map after 30 s and fails after 5 min (`NOT_PICKED_UP`, `NEVER_PICKED_UP`).
- **Permission prompts on the map** (`hosts/permissions.ts`, `plugin/hooks/`, `viewer/src/permission.tsx`; this is Claude
  Code's, Codex's is below): a build used to sit waiting on a prompt in a terminal nobody was looking at, with the map saying "working". The
  plugin's hooks call two tools on this session's own MCP server (`mcp_tool` hooks; the tools are answered but not
  listed, so Claude never sees them). `PermissionRequest` can allow or deny; the terminal's prompt shows at the same
  time and the first answer wins, so the hook waits (up to 25 min) without blocking anyone. Only while the session has a
  request in hand (`bridge.working`): other prompts are the terminal's alone. Outside auto mode Claude Code also asks
  about illuminate's own tools, every time, and the one for `illuminate_listen` came with nothing in hand, so only in the
  terminal, and the next question on the map waited on it: once one of them has run (so it was let through), the hook
  allows the rest that only pass work (`PASSES_WORK` in `claude-code.ts`; not `illuminate_capture`). The map shows what is asked whole, hidden
  characters written out, or (too long, a plan) says to answer in the terminal. Computer use's app prompt
  never reaches that hook; the `permission_prompt` notification does, after 6 s, and says to go to the terminal. A "no"
  in the terminal cancels the hook's call; a "yes" says nothing, so the next step heard (While the agent builds, below)
  clears it. The hooks file isn't `hooks/hooks.json`, so nothing but Claude
  Code's manifest picks it up. The channel's own permission relay was not used: it needs `claude` started with the
  channels flag, which nobody does. In the preview, ask to "run the tests" (or about the "computer").
- **While the agent builds** (`hosts/steps.ts`, `hosts/during.ts`, `plugin/hooks/step.mjs`, `runAsked` and `stopJob` in
  `server.ts`; `AtWork` in `bridge.ts`): people stay on the map for the whole build. What illuminate needs for that is to
  hear each step the agent takes and to speak to it in between, which both agents' hooks allow: a script runs after each
  batch of steps in Claude Code (`PostToolBatch`), before and after each step in Codex, and when a turn ends, and prints
  what illuminate has to say. It is a script because a hook that calls the MCP server shows an error after every step, in
  every project, when that server isn't running (both agents). It finds illuminate through a file named after the session
  in `~/.cache/illuminate/work/` (a port on 127.0.0.1 and a secret), so elsewhere it does nothing. Codex gives its chat's
  id with each call; Claude Code doesn't, so a hook on illuminate's own tools says it (`SESSION_TOOL`).
  - *Saying more*: the question box stays open, and what is typed there (`POST …/say`) goes in after the current step.
    Unheard when the work is done, it becomes the next question; unheard when it stopped, it goes back in the box.
  - *Stop* (`…/stop`): the agent is told after its step, and refused (Codex) or cut off (Claude Code, `continue: false`)
    if it goes on. What was changed stays. If it can't be told within 20 s the map says it may still finish its step.
  - *It stopped*: a turn that ends without handing in is reminded once (`Stop` hook), then the map says so, with the last
    thing it said; interrupts and API errors are said too. Codex says nothing at its usage limit, so after 2 minutes
    without a step the map says it may have stopped. *Try again* (`…/again`) runs the question again, or carries on with
    a half-made change in the same turn of the conversation.
  - *Its questions*: Claude's `AskUserQuestion` is answered through its permission hook; Codex gets
    `illuminate_question`, since its own question tool is off outside plan mode (when on, its hook brings it to the map).
    They show where Allow shows (`questions.tsx`), in auto mode too. With no map open, Codex asks in its own window.
  Checked with Claude Code 2.1.345 and both Codex versions below. Claude Code's usage-limit error is from its docs only,
  and no hook was run on Windows. In the preview: "take your time", "go quiet", "ask me one", "ask me two things".
- **Permission prompts from Codex** (`hosts/codex-permissions.ts`, `plugin/hooks/codex.json`): Codex waits for its
  `PermissionRequest` hook before it shows its own prompt, so whatever waits on the map holds Codex up. People work on the
  map first, so the map asks first, but only what they can see there: exactly one request must be in hand for the hook's
  chat and turn (`takenBy` in `codex.ts`, from the `_meta` of the call it was handed over in: it moves to a later turn only
  when handed to the same chat again, and never to another chat), Codex's auto review must be off there
  (`auto_review_enabled` in the same `_meta`: with it on, Codex decides by itself, but runs the hook first), and a tab must be open on the map that asks (`showing`
  in `server.ts`). Otherwise it returns `{}` at once and Codex asks itself; later it does so when the person presses
  Answer in Codex (`handTo` on `Asking`, so the page never asks which agent it is), the tab has been gone 3 s or out of
  view for 1 min (the page says over its WebSocket every 5 s that it is in view), or after 5 min. The bar says where it
  happens and the most that allowing it can mean (`where`, `scope`), since the hook doesn't say what access goes with it.
  A tool or payload it doesn't know, or too much to show, is left to Codex. Long text scrolls in the bar, and Allow works
  from the start: waiting for a scroll to the end was tried and dropped as a chore. How a prompt ends in Codex can't be
  seen from here, so the map only adds a line that Codex asked. Esc in
  Codex cancels the call, which clears the map. The hook sees commands, patches and MCP tools; not direct network grants. Codex stops at the shorter of the hook's `timeout` and the server's `tool_timeout_sec` (60 s by
  default), so `.codex-mcp.json` raises that; `tool_input` arrives as an object; and naming a field the event lacks
  (`${agent_id}`) fails the hook. Codex runs a plugin's hook only once the person trusts it, and any change to the
  plugin, the version alone included, asks for that again. Checked with the real CLI (0.173.0) and the one in the
  desktop app (0.176.0-alpha.10) and a scripted model. `PREVIEW_AGENT=codex npm run preview` shows its three buttons.
- **What it is on** (`hosts/now.ts`, `NowLine` in `panel.tsx`): while an agent works for the map, the working card shows
  its latest words between steps (read by `plugin/hooks/step.mjs` from the end of its conversation file: Claude Code's
  `assistant` entries, Codex's assistant messages, which it marks `commentary`; neither promises the format, so anything
  unexpected means no words; not a line that leads straight into one of illuminate's own tools, like Codex's "I'll pick
  up the request from the map", nor anything from before the person's latest message or on show when the work arrived) and what has run for 10 s or more, with how long: a command (Claude Code's own description
  of it; Codex gives none, so its command), a helper (named by the Agent call's description), or what it left running
  when its turn ended (Claude Code lists those at Stop; the list empties once they finish). Nothing is asked of the agent:
  a tool to report through would cost a round trip each time, and during a long command it can't call anything anyway.
  Claude Code's hooks for this (before and after each tool, subagent start and stop) run async, so they never hold it
  up, and can arrive out of order: the tracker remembers calls already over, and the batch's end closes them too.
  Codex's run on the hooks it already had. Checked with real Claude Code 2.1.346, the Codex CLI 0.173.0 and the app's
  0.177.3 (a scripted model; a command Codex polls later gets its after hook when it really ends); Codex's subagent hooks
  only from its docs, since a scripted model gets no `spawn_agent`.
- **Codex** (`hosts/codex.ts`, `hosts/codex-queue.ts`, `hosts/codex-reply.ts`): Codex identifies itself as `codex-mcp-client` and opens maps in the
  default browser. The skill passes the project path and the current chat ID from `printenv CODEX_THREAD_ID`
  to `illuminate_map` or `illuminate_open`. With a paired chat, the page
  has a question box. Between turns the bridge queues a ticket in that chat. Codex claims it with
  `illuminate_next`, submits its work, and the checked answer appears on the map. Pairing later updates open
  pages over their WebSockets, keeping their URLs and running jobs. Opening or making a map from another chat on the same connection directs future page questions there.
  Chat questions work with or without pairing. A chat is paired only if its Codex is 0.149.0 or later (`QUEUE_SINCE`, read from the version Codex gives when it connects: an older chat leaves a queued turn waiting forever) and a CLI with `codex queue` is found (the Codex that started illuminate, found through its parent processes, else PATH's, else the ChatGPT app's on macOS; on Windows, each from `where.exe codex`, and since Node runs no `.cmd`, npm's `codex.cmd` as the `codex.js` it starts, through Node: `windowsCommand`). Without pairing, the page directs the person to the chat, and says why when they can change it (`whyChat`: their Codex is too old, or none new enough was found); a new-map offer there is asked for in the chat too, since nothing would pick up work started on the page. `illuminate_ask` uses the map URL or the most
  recently used map, including the selection or walkthrough step reported by the page. `chatReply` returns the
  checked answer and cited lines for Codex to post there. Fix approvals stay on the page.
  Codex has no background listening call. Tool waits return within 40 s, and requests over 28k characters
  come in parts through `illuminate_more`. `PREVIEW_AGENT=codex npm run preview` shows the unpaired page, `PREVIEW_AGENT=codex-old` the page for a Codex too old.
- **Proposals** (`Proposal` in `core/src/format.ts`, `asProposal` in `core/src/check.ts`): asked how something would
  change, Claude draws the code as it is and the change on top (`PROPOSAL_RULES` in `prompts.ts`). An addition is
  `pending` until the facts show its `symbol`, call, request or import, then `done` and simply confirmed; a change or
  removal is `pending` while its cited code is there and `done` once it isn't. So re-checking the same map after the
  agent builds the change shows what got built, with nothing stored. A proposal the code already settles when the map
  is being written (`settledProposals`) was misread: the maker sends it back and the explainer doesn't draw it. In an
  answer, new proposed boxes go in `add` and existing ones are marked through `propose`. A `then` arrow or a box with
  no `symbol` can't be detected as built and stays proposed. A sketch element may be `proposed`, and the checker drops that mark once the file has its text.
  A map with something still proposed gets a switch in its key (`PlanKey` in `graph.tsx`, `viewer/src/plan.ts`): Now
  (what is proposed is a faint shadow), With the change (what is new is solid with a "New" badge, what would go is a
  shadow), or Both (the change drawn on top, dashed: the default). When the proposals are on two or more ways through,
  each option is a view of its own, and the other option's parts are shadows. Like Before / After, nothing moves.
  When a question asked on a map writes code (`writtenBetween` in `git.ts`) that the map shows (a file it cites, or
  where a proposed box's function would go: `showsWritten` in `built.ts`), or builds the map's plan, the answer (and the
  report on the change) is shown first, then, before the job ends (so the agent gets it in the same turn), the session
  that wrote the code is asked whether the change matters to what the map shows and, if so, updates the map to the code
  as it is now (`updateToBuilt` in `server/src/built.ts`, `builtPrompt` in `prompts.ts`, a patch with repair rounds like
  the maker's): what was built cites the new code (a proposal built stops being one), a removal becomes `removed`, and
  `since` is set to the commit the code was at when the question was asked, so the map becomes a map of the change with
  Before / After. Claude decides, given the files written and any proposals: what the checker sees of a proposal is only
  a hint, since much of a plan can't be seen built from the code (arrows between screens, a function named differently
  than planned), and a change can touch a file without changing anything the map draws (tidying, a rename inside a step).
  What isn't built stays proposed; an update that can't be used leaves the map as it was, and so does an empty one (the
  change doesn't matter here, or the files were an editor's autosave, a formatter, the person's own edits), so a map
  never turns into a change map of nothing. Code that the map doesn't show costs nothing: no request is made. The
  comparison is with a commit, so uncommitted work from before the question counts as part of the change.
  A map that is both (part built, more proposed since) still shows one switch, the one for what the conversation did
  last (`lastDone` and `switchOf` in `viewer/src/views.ts`: the answer a build came from is marked `built`; a later
  answer that proposed something wins over it): Before / After with what is still proposed dashed on top, or the
  proposal's versions on the code as it is now. The map follows the conversation instead of piling up contexts; the
  export offers the same switch.
  Related maps (linked through `meta.parent` either way, `familyOf` in `built.ts`) follow the same way, plan or not:
  once the map asked on is updated and its job has ended (so it is free to ask on again), each related map that shows a
  file the build wrote catches up in turn, as a job of its own on that map (`catchUp` in `server.ts`: its page shows it
  updating, with Stop), in the same session. That map records `meta.builtFrom` (which map, after how many of its
  answers), so its switch shows Before / After until a later answer there proposes something. Unrelated maps are left
  alone; if the build broke what one shows, its top bar says so when it is next checked. Only built code travels between
  maps: a proposal stays on the map it was made on (a bar offering to bring proposals into related maps was tried and
  dropped, to keep this simple). The agent is one session, so a question asked on any map while it works on another
  waits its turn, and the map says so ("… is finishing something else first. This is next."); nobody is told it isn't
  listening until that work is done (`wait` in `bridge.ts`).
- **Changes** (`since` and `removed` in `core/src/format.ts`, `core/src/base.ts`, `server/src/changes.ts`,
  `CHANGE_RULES` in `prompts.ts`): asked what a change did, Claude draws the code as it is now and sets `since` to the
  commit to compare with ("HEAD" for work not committed yet). The maker pins that to a full hash (`pinned` in
  `maker.ts`), so the map shows the same change after a commit. `check()` reads the old version through git
  (`createBaseReader`: same secret and path rules, nothing checked out) and puts `change` on each claim: a box that
  names a function is `added` if the function wasn't there and `changed` if its signature or body hash differs (with
  the lines, `lineDiff`); a box that names none goes by its cited lines; an arrow is `added` when the facts didn't
  show it then, or a line that proves it is new. A `removed` box or arrow cites the code as it was, and is confirmed
  only if it checks out against the old version and is gone now. The head start lists what differs from the last
  commit, by file and function (`recentChanges`), which is how the CLI's Claude, with no shell, knows where to look.
  The comparison is with a commit, so it can't tell who made a change: uncommitted work from before a task counts
  too. The viewer draws a key on the map with a Before / After / Both switch (`ChangeKey` in `graph.tsx`): Both is
  the code now with removed parts drawn in; Before and After draw what isn't in that version as a shadow (a faint dashed outline, class `ghost`), so no box moves and the map keeps its shape. Claude is
  told to draw the unchanged steps the change plugs into, so the change reads against something.
  A changed box may carry `before` and `after` (a few words each, written by Claude): the Before and After views show
  them in place of its code line, and its bubble shows both, so the two views read differently even when nothing was
  added or removed; they are shown only on a box the checker marks changed. When a changed box does something different enough that its
  name would be wrong for the old code, Claude may also give `nameBefore`, its name then, which the Before view (page
  and export) shows as its title; most boxes leave it out. A box that names no function is new when
  none of its cited lines were there and none of the new ones is inside a function the commit had (`inOldCode`), so
  new code in an old file is "added", not "changed". `since` is pinned to where the work started (`forkPoint`: the
  commit itself when it comes before HEAD, where this branch left it for another branch, so "main" works for a pull
  request even after main moves on).
  `npm run preview` makes a change to its copy and maps it for a question with "changed" in it.
- **Journeys** (`JOURNEY_RULES` in `prompts.ts`, `view: 'journey'` in the format, `layoutJourney` in `viewer/src/layout.ts`,
  `JourneyNode` in `graph.tsx`): asked what a person sees or goes through, Claude draws only screens, actions and
  choices (`kind`: `screen`, `action`, `choice`), with whatever runs behind a screen folded into one arrow. Every box
  and arrow still cites code and is checked the same. The viewer draws it as a user flow: one line left to right, no
  area boxes (a stage's name sits over its first box), a diamond for a choice, a pill for an action, and no code on
  the boxes (select one to see it). A journey is one main path with branches: a box or arrow off the main path names
  its `branch` in the person's words (none = main path; drawing only, the checker ignores it). With any branch,
  `layoutBranches` puts the main path on one straight line that never wraps, each branch below the step it leaves
  from (starting halfway to the next step, so arrows from later steps pass between its boxes), stacked without
  overlapping, and works out every arrow's path (`routes`). Branches get one of five colours (`journey.css`) in the
  order they leave the main path, with a key at the top left under the change key. Without branches the old layout
  is used unchanged. `npm run preview` returns the journey fixture (`care-app.journey.json`, three branches) for a
  question with "journey" or "go through" in it, or set `PREVIEW_QUESTION`.
- **Ways through** (`BRANCH_RULES` in `prompts.ts`, `branch` in the format, `branchNames` in `viewer/src/layout.ts`,
  `BranchKey` in `graph.tsx`): any map, not only a journey, can name the ways through it on their boxes and arrows (two
  ways in that meet later, an error path, the options of a change to compare: "A: …", "B: …"); what the ways share
  carries none. Drawing only, the checker ignores it. Each way gets one of five colours (`journey.css`) and the key
  says "Shared" for the rest ("Main path" on a journey). A journey also places its branches (`layoutBranches`); every
  other layout leaves positions alone and only names them for the key. A proposed box on a way keeps its dashed look
  and badge, in that way's colour, so options can be told apart. Clicking a way in the key shows it alone: the other ways
  go faint as shadows (ghost `off` in `views.ts`, so nothing moves) and what they share stays; clicking it again shows
  them all, and pointing at one lights its path (`BranchKey` in `graph.tsx`). The export draws what is shown. It began
  as a switch per way, for comparing a plan's options, but people mostly want to see one path, which took clicking every
  other one.
- **Inside a box** (`core/src/inside.ts`, `insideSection` in `prompts.ts`, `POST /api/maps/<id>/inside`,
  `viewer/src/submap.ts`, `submap-view.tsx`): a box, or a whole area, can open into a map of its own inside. An area's
  title is a button that selects it (`areas` in the selection, a chip in the question box); it opens when its boxes
  (two or more) reach enough together (`openableAreas`), is saved with `meta.parent.area`, and its edge arrows are the
  ones that cross its border. The inside map's question is the one they typed, if they asked in words, else written
  from the box. Clicking "Draw what's inside" is the person's call; what the map looks like is Claude's (the kind
  picked when it was offered goes to the maker, `kindSection`; from the button, the maker decides). Once drawn, an
  inside is reused whatever is asked: questions go on the inside map itself. Which boxes can is code,
  never a model (`openable`): the box's function (its `symbol`, or the one around its first cited line) followed a
  couple of calls deep through the call facts, counting functions of 5+ lines not already on the map; 3 or more, or a
  function of 40+ lines itself, and it opens. Measured on the saved maps, that is about 6 boxes in 10 of an overview
  map, so a box that can open says so only in its bubble ("Draw what's inside", about a minute); the person clicks,
  never the model. The server makes it like any map, with a question written from the box (`insideQuestion`) and a
  section saying where it starts and ends on the outer map, its code, and what it calls; it is saved with
  `meta.parent.box` (no format change), and each map's payload says which boxes open, which insides are drawn and
  which are being drawn (`insides`, also sent as an `insides` event). A drawn one shows "⤵ Map inside" on its box and
  a preview in its bubble; Go inside (or a double-click) grows the box's outline to fill the canvas while the map
  zooms in, and the inside map shows the outer map's arrows into and out of the box faintly at its edges, beside
  where it starts and ends (its leftmost and rightmost boxes, so a journey's main path or a timeline's lane), with a
  breadcrumb back. Esc (with nothing else open), the breadcrumb, an edge chip or the browser's back button goes out:
  the canvas shrinks back into the box. Going out steps back through history when we came in, so back and forward
  don't loop. Reduced motion cuts instead. In an agent's chat (Codex unpaired) the bubble says to ask there instead.
- **Kinds of a box** (`variantsOf` in `core/src/inside.ts`, `kindsSection` in `prompts.ts`, `viewer/src/variants.tsx`):
  extending a box has two meanings, so its bubble has two buttons that work alike: Draw what's inside (how it works,
  a map of its own) and Show variations ("kinds" in the code: the several like things it stands for, its agents, kinds
  of message, plans),
  which a tester's "agents" box opened into the machinery around instead of the agents. Show variations is offered where
  code guesses the box stands for several kinds (`variantsOf`, sent in `insides.variants`: a `switch` with 3+ named
  cases, 3+ functions it calls sharing a first or last word, 3+ self-named entries in a list, or 3+ values compared
  against one field that isn't a state; measured on two repos' saved maps, these found all 16 real cases and about as
  many false ones, so it only suggests). Pressing it asks about the box with `expand: 'kinds'`, which only tells Claude what was asked
  (`kindsSection`) and passes the guessed names to look at; how to draw them is Claude's judgement, with the tools
  every answer has, so typing the question gets the same as pressing (Claude Code and Codex alike). Those include
  `split`, the box's variations in its place (a box per variation in `add`; the server accepts it only if they checked
  out and are in the box's area, else they stay as ordinary additions), whose description carries the drawing
  principles: the box's own arrows stay on it, so add arrows only where one differs; a way of its own only for one
  reached from or leading to a different part of the map; more than about 5 grouped into families; `ways` when they take
  different paths through boxes already there; words when they barely differ. Up to 8 boxes for it. Numbered rules
  for which form to pick were tried first and dropped: the tools and principles are enough. A list of kinds on the box
  was tried first: it read as a longer description, not a bigger map, and Claude reached for it instead of drawing.
  While the answer is shown, a split box is drawn as a frame around its kinds (`splitsOf` in `state.ts`, `FRAME` and
  `Splits` in `layout.ts`, the frame in `graph.tsx` and the export): its name on top, its kinds stacked inside where it
  stood, only what was below it in its area moved down, and its own arrows kept on the frame, so Claude adds arrows only
  where a kind differs. Making the box give way and its kinds repeat its arrows drew the same arrow once per kind, which
  tangled the map. Variations inside a frame are shorter boxes (`FRAME.kind`: name and code line), and arrows that two or more
  of them share (to the same box, or from it) are drawn once, from the frame, naming each (`sharedArrows` in `state.ts`;
  the map keeps every arrow). Past about 5, Claude groups them into families. A variation gets a way through of its own only when it is reached from or leads to a
  different part of the map (otherwise every split filled the key with colours). The newest variations answer for a box
  wins the map (`supersededKinds` in `state.ts`): earlier ones for it are hidden, stay in the conversation, and showing
  one again hides the others, so Ask again replaces instead of piling up. Afterwards the button shows or
  hides that answer (`kindsOf`, set by the button or by any answer that drew a box's variations in its place), with no
  new request, and Ask again asks afresh (hiding what was drawn). Journeys have none. In an agent's chat (Codex unpaired) the
  bubble says what to ask there. `npm run preview` answers it on the rules box by splitting it.
- **Timelines** (`TIMELINE_RULES` in `prompts.ts`, `view: 'timeline'` in the format, `layoutLanes` in
  `viewer/src/layout.ts`): Claude's call, like a journey, for parties that take turns where the order between them is
  the point (a handshake, a login through an outside service, a payment and its webhook, a swap across chains). Each
  area is a lane across the whole map, one under the other, and each box sits in its area's lane, in its column in
  time (`timeColumns`: how many steps after the start it is, following the arrows; loops are broken where they turn
  back, so only an arrow that goes back points left). A flow that comes back to a place reads in order instead of
  zigzagging, which the area layout can't avoid. Boxes in one lane are joined side to side, and labels wrap to fit
  between them (`.lanes .link-label`). Not used for one-way flows (the area layout already reads in order, and lanes
  only make the map wider) or for maps built around one function that calls the rest (arrows there say who calls
  whom, not when).
- **Screens** (`core/src/screens.ts`, `server/src/screens.ts`, `viewer/src/screen.tsx`): a box may carry an optional
  `screen`, and the model decides when one helps (`SCREEN_RULES` in `prompts.ts`). The usual one is a `wireframe`:
  the map defines each page once in `pages` (regions in five fixed slots: top, left, main, right, bottom; each region
  names its file and a few elements), and a box shows its page with its own region and element marked. `checkPage`
  confirms each region's file is the page's file or one it imports (however many steps) and that every element's
  text is in that file; a region that fails is left off. Which slot a region is in can't be checked, so the drawing
  says the layout is approximate. Nothing has to be running for a wireframe. In a box's bubble it is laid out at a
  page's width and scaled to fit, like a thumbnail (`FitWireframe` in `screen.tsx`; dragging the bubble wider grows it
  up to full size), and its styles are in `viewer/src/wireframe.css`. The
  walkthrough bubble shows no pictures: the boxes it lights up carry theirs. The other kinds: `capture` (a screenshot
  illuminate took itself with the installed Chrome, headless, clean profile, only of localhost pages or HTML files in
  the repo; saved with a record under `.illuminate/screens/`), `image` (a repo image the cited code names) and `sketch`
  (one component's visible things as a list, every element's text in its markup file; now only asked for on proposals,
  where it can show elements that aren't there yet). `check()` reports them under `report.screens`, not as
  claims: a screen that fails is not shown, and the box stays. The channel offers `illuminate_screens` (what the repo
  can show) and `illuminate_capture` (returns the image for Claude to look at). On a
  journey of a Next.js or Vite app, the app's own screens come first and wireframes are the fallback (Real screens).
  Other than that illuminate never starts the app. The CLI's Agent SDK session has no capture tool yet, so there it can
  only use `image` and `sketch`.
- **Real screens** (`server/src/pictures.ts`, `real-screens.ts`, `app-plan.ts`, `app-run.ts`, `app-shots.ts`,
  `app-consent.ts`, `viewer/src/pictures.tsx`): a journey is drawn without wireframes and shown at once (`REAL_SCREENS_RULE`
  in `prompts.ts`), its screen boxes saying "Loading screen". Then, in the same session, Claude writes sample replies
  for the requests the app makes and how to reach each screen (`AppPlan`); it draws nothing. illuminate runs the app's
  own dev server on a private copy and takes the pictures with headless Chrome, one browser profile per screen, and puts
  each on its box as a `capture` (source `app`, so the caption says "sample data"), checked like any other. A picture is
  used only if the app ended up at the right address, shows the words Claude said mark that screen (`shows`), and reports
  no error. One round to fix what failed, told what the page showed, logged and asked for without a reply; a right
  screen with some data missing is then used; boxes still without one get a wireframe (`sketchScreens`).
  It runs the project's code, so the page asks once for each project, and the answer is kept in illuminate's folder
  (`~/.cache/illuminate/apps/allowed.json`), never in the project, which could otherwise come with it filled in. The
  copy leaves out secrets, databases and git history; the app gets none of the person's environment, its server's
  `fetch` is answered by illuminate, and it can't connect to anything outside or already running here (`PRELOAD`). On
  a Mac `sandbox-exec` also blocks the network, reading the home folder and writing outside the copy (Turbopack's Rust
  half doesn't go through Node); on Linux and Windows there is only the Node part. Pages that read a database directly
  can't be pictured. Questions can be asked meanwhile: a map changed by an answer keeps the pictures taken since
  (`keepScreens`). In an agent's session the turn lasts until the screens are in (`awaitingScreens` in `channel.ts`).
  Tried on three real apps with a live Claude (2026-12-11): 16 of 19 screens, all 16 the right ones, done 43 to 69 s
  after the map; the 3 missing read their data off a blockchain. React Cosmos was tried instead and dropped: 146
  packages, a fixture per screen, and no help with data. Expo apps get wireframes for now.
- **The design page** (`illuminate_ux`, `/illuminate:ux`, `illume ux "<part>"`; on branch `ux`, an experiment for people
  who do their own UX with agents): a page of its own (`/ux/<id>`, `ux.tsx` and `ux-*` in the viewer) where the app's
  flow is made of its screens, drawn from the code and changed there. The map behind it is an ordinary
  journey of screens only, marked `meta.ux` and checked like any other (Open as a map shows it).
  - *Starting a flow* (`ux-start.tsx`, `ux-menu.tsx`; `DESIGN_MAP_SCHEMA`, `designs` in `server.ts`): the page at `/` asks "What do
    you want to work on?" and lists the flows (and the code maps); `/illuminate:ux` on its own opens it, and the title of a flow is
    a menu of them with New flow. One box for a part of the app, a change to one, something it doesn't have, or a new app:
    the first request looks in the code and says which. No boxes back (`nodes` empty, allowed only here: `parseMap`'s
    `empty`) means the app doesn't have it: the canvas is empty and what they typed becomes the first message, answered with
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
    while it works, a message goes in after its current step (as on the maps); unheard, it is the next turn.
  - *Versions*: the one way to draw what isn't built (`RawVersion`; `drawVersions`, `builtAs`). They come with the reply, or
    in the middle of the work through the tool `illuminate_draw` (`draw` on `AgentRequest`), which is how a change is seen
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
    new screens drawn), with the same tool as any version, and code compares it with the flow as it is and marks what is
    new, moved or gone (`changeOf`, `shownIn`). What code worked out is told back to the agent (`Drew.shown`). It is stored
    as the difference (`FlowChange`), laid over the current flow each time, so it still fits when the code changes under
    it. The person's own changes (`FlowEdit`: drag a screen, × to take out a screen or an arrow, ↩ to put back,
    pull the → on a screen to another one to connect them) make a version too, "Yours",
    which the agent sees and can draw from; changing one of the agent's starts a "Yours" and leaves the agent's alone.
    Flipped between like a screen's versions, one Go with this one. What is gone is laid out under the new flow, so that
    reads as it would be. Once one is built only the flow as it is now shows, with no Before / After, and the ones it was
    compared with go (they were drawn against a flow that is no more); Undo brings them back. It replaced a plan with its
    own Build button and a What would this break? button: two ways of proposing, one of them only the person's. The maps'
    proposal format isn't used: those are claims about code, one mark a box, and hold one change at a time.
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
    first one it was tried on) got the yellow wireframes, which said nothing about how it looks. So the agent draws every
    screen as HTML from the screen's own code, with one stylesheet for the app's look, in the frame people use it in
    (`FRAMES`), whatever it is written in, with nothing to install or run. Kept in `.illuminate/drawings/<id>.json`, never
    in the map. Code checks that a drawing is only a drawing (tags, no scripts, no files but the repo's pictures and
    fonts) and looks its words up in the files it was drawn from: what isn't there goes back to the agent once, then is
    named on the page; what the app fills in is marked `data-sample`. How it looks can't be checked, so the page says it
    isn't a screenshot. It is shown in a frame that can't run anything (`sandbox`, and the rules it is served with).
    What comes back with a change says which drawings look different now (`settle`); a file changed elsewhere marks the drawings made from it out of date (`stale`).
  - *Live screens* (`live.ts`): optional, for apps that can be run here (Real screens): real pictures take the drawings'
    place. While a page is open the private copy of the app (Real screens) stays running. The
    project's files are looked over about every second, what was written is brought in, and every screen is pictured
    again, with no model: the way to each screen and its sample data are kept in `.illuminate/plans/<id>.json`. Only a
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
    files. `npm run preview:ux` opens it with that agent and the real app and browser. `npm run dev-plugin` builds the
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
- **Code** (`core/src/code.ts`, `viewer/src/code.tsx`, `code.css`, `editor.ts`): selecting a box or arrow lists its
  cited lines as chips, each ✓ once checked; clicking one opens its code right under it (one at a time, nothing
  remembered, so each box starts as its list), headed by the function's name and Open in your editor, since the chip
  names the file. The code is the function it names, or the one its cited line is in (whole when short, the lines around the
  citation when long, plain lines for a language the facts don't parse), with cited lines marked, coloured by language (`highlight.ts`, Prism tokens built as React elements; a language
  it doesn't list shows plain). With the code open the bubble starts bigger (600px, CSS `:has`). `codeOf` builds it
  on request (`GET /api/maps/<id>/code?item=`), locating lines with the checker's own `checkEvidence`, and
  `when=before` reads the commit a map of a change is compared with. An answer
  adds to the map only when seeing it drawn helps answer the question; Claude decides (going deeper into one box as a
  whole is Go inside, see Inside a box). And each
  block links to the person's editor (`vscode://file/…:line`; the choice is kept in localStorage), so illuminate
  never has to be an editor. An answer may carry `notes` (a citation plus a sentence about that line, `RawNote` in
  `schemas.ts`): `checkNotes` keeps the ones whose line is found when the answer comes in, and `codeForNotes` checks
  them again each time they are shown under the reply, folded away behind "Show the N lines in the code" until
  opened (`AnswerCode` in `code.tsx`): open at once, a few notes each opening a whole function buried a short reply. Nothing about code is stored except those notes.
- **Updates** (`server/src/updates.ts`): the release build stamps the version in (`__ILLUMINATE_VERSION__`); a checkout
  has none and never checks. Otherwise illuminate asks npm for its version tags at most once a day (the newer of `latest` and the agent's own `releaseTag`) (cached in
  `~/.cache/illuminate/`, off with `ILLUMINATE_NO_UPDATE_CHECK` or in CI) and says a newer one at most once a day: the
  channel adds it to the first `illuminate_map` result for Claude to mention (the plugin starts it with `--via plugin`, so
  Claude offers the two plugin commands and runs them only if the person says yes; how to update is each agent's own,
  `updateAdvice` in its `hosts/` file), the CLI prints it. It never updates
  anything itself. Claude Code's own plugin auto-update is off by default for third-party marketplaces; the README says
  how to turn it on.
- **Placeholders** (`facts/src/facts/stub.ts`, `stub` on a symbol fact and on a box's `ClaimCheck`): a tester's
  architecture map showed stubs as working code, and the check couldn't tell (it proves code exists, not that it does
  anything). The scan marks a function a placeholder when its body is empty (`pass`, `...`, `{}`), only raises or throws
  "not implemented", or only returns a fixed value with a TODO, mock or hard-coded comment by it (or returns something
  named mock, fake, dummy or sample). Never flagged: abstract and Protocol/ABC methods, overloads, constructors and
  names meant to be empty (`noop`, `dispose`, `deactivate`…), anything whose comment says it does nothing on purpose,
  and, outside Python, an empty method or inner function with no TODO-like comment (a hook or callback left empty).
  Measured on 28 repos (~14,000 functions): 5 flagged, 3 real; none of the 1,206 boxes on saved maps. `check()` puts
  `stub` on a confirmed box whose function (its `symbol`, else the one around a cited line, `functionsOf`) is one, and
  counts them (`summary.stubs`); a proposed addition whose function is only a placeholder stays `pending`. The map
  badges the box "Not built yet" with stripes, its bubble says which function and why, and the top bar says how many
  aren't built yet beside "Every part is in the code" (the code is there). The head start lists the repo's
  placeholders, and `DRAWING_RULES` asks Claude to say what such a step does now. The export doesn't show it yet.
- **Fix** (`fixes.ts`): `proposeFix` records file hashes → `applyFix` writes only if they still match →
  `connectAfterFix` draws the new edge and closes the gaps it fills → `undoFix`.
- **Serve** (`server.ts`, `store.ts`): maps persist as `<repo>/.illuminate/maps/<id>.json`, with their answers and where
  each fix stands. Jobs and Undo data (the files before a fix) are in memory only. Binds 127.0.0.1, requires a token,
  checks Host and Origin; the viewer gets job progress over the WebSocket. Open WebSockets also count as open tabs: with `autoStop` (the CLI and the channel set it; the channel
  after 5 s) the server stops itself once none are open and no job is running, and `POST /api/stop` is the page's Stop
  button. An open map keeps up with the code (`recheck` in `server.ts`, code only): re-checked every 3 s while a
  question about it is being worked on (Claude may change the code) and once more when it's done, and when the page
  comes back into view (`POST /api/maps/<id>/recheck`); pages hear only when the map or its result changed.
  While a question runs, the server also notes which files have been written since it was asked (`treeState` and
  `writtenBetween` in `git.ts`: file names, sizes and times from git's view of the working tree, never contents,
  secrets, `.illuminate/` and what editors write on their own (`isEditorWritten`: `.specstory`, `.vscode`, `.idea`,
  `.DS_Store`…) left out; agents don't report their edits) and tells the page (`building` event, kept on
  the job). The page shows "Building" in the top bar, "<agent> is changing the code · N files" with the files in the
  working card and the question box (`working.ts`), and "Being changed" on boxes whose own code it changed (`fingerprints` and `changedBoxes` in `core/src/fingerprint.ts`: each box's functions' body hashes, taken when the question is asked where the agent edits, compared while it builds; marking every box citing a written file lit a whole map when a big file got a few edits); a proposal
  the code just caught up with flashes once (`useJustBuilt` in `graph.tsx`). No count of proposals: a build doesn't go
  one proposal at a time. While the map is updated to what was built it says "Updating the map".
  Asked on the map to change the code, where the agent can edit (the channel sets `agentEdits`), Claude first answers
  with a short acknowledgement (`changesCode` on the answer; `CHANGE_ASKED` in `prompts.ts`), shown at once. While the
  job stays open, it is then asked to make the change (`changePrompt`, `makeChange` in `server.ts`) and returns a report
  of what it changed (`RawChangeReport`), shown under the acknowledgement in the same turn (`changed` on the answer,
  `ChangedCard` in `panel.tsx`; its lines through `answers/<id>/code?of=changed`). Without this, Claude replied "I'll
  build it in the terminal", the job ended, and nothing watched the build. Elsewhere (the CLI, read-only) a change is
  still a proposed `fix`. Tabs learn it stopped from WebSocket close code 4000 (`STOPPED_CLOSE_CODE`), so every page must keep one
  open; they then try `window.close()` (browsers allow it only for a tab with one page of history) and otherwise say
  illuminate stopped. In the channel, a stopped page server ends any listening call (Claude is told not to listen
  again until asked), and the MCP server stays connected so the next illuminate call starts a new page server.
- Server tests use `scriptedAgent` and `copyCareApp` from `packages/server/test/helpers.ts`; follow that pattern
  rather than mocking the SDK.
