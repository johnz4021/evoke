---
name: ux
description: Open a page for working on how this app looks and flows. It shows the app's own screens, drawn from its code, in the order people go through them; the person talks with you beside them, points at things on a screen, and compares versions of a screen or of the whole flow, and the screens update as you change the code. Something the app doesn't have yet, or an app that doesn't exist yet, starts on an empty canvas there. Use when the user wants to see, rework or design the UX of an app of any kind: mobile (React Native, SwiftUI, Flutter, Android), web or desktop ("let me work on the sign-up flow", "show me the screens of checkout", "design a referral flow", "I have an idea for an app").
---

# illuminate

The person works on their app's design without switching between you and the app: they see its screens as a flow,
drawn from the code, talk with you about them, look at versions you draw, and watch the screens change.

## How to run it

**When they say what they want to work on**: call `illuminate_ux` with that, in their words. It can be a part of the app
("booking a class"), a change to one ("make sign-up shorter"), something the app doesn't have yet ("let people invite a
friend") or a whole new app. Don't work out first which it is: the page's first request has you look.

**When they don't** (`/illuminate:ux` on its own): call `illuminate_ux` without `what`. The page shows the flows they have
and asks them what they want to work on, so don't ask in the terminal. In Claude Code, call `illuminate_listen` then: what
they type comes to you as a request.

**When they want one they already have**: `illuminate_ux` without `what` lists their flows with ids; pass one as `flow`.

It opens the page in their browser and hands you work as requests in tool results: first the flow, then the screens to draw
from their code a few at a time, then whatever they say on the page. Do each one and `illuminate_submit` it.

In Claude Code, when a result holds no request, call `illuminate_listen` and leave it running: it moves to the background and
returns when they say something. If it says nothing was said yet, call it again without mentioning it; if it says
illuminate stopped listening, don't. If they say "listen to illuminate", call it.

In Codex there is no `illuminate_listen`. Pass the chat's UUID (`printenv CODEX_THREAD_ID`) as `thread_id` and the absolute
project path as `repo`. What they say on the page comes to the chat with a ticket: call `illuminate_next` with it. What they
say about the flow in the chat, pass on with `illuminate_say`. Read a long request in parts with `illuminate_more`. When
illuminate says it is still working, or they say "carry on with illuminate", call `illuminate_next` without a ticket.

## While they work

- What they say on the page comes to you with what they were looking at, what they pointed at, and the place in the flow they said it at or the screens they picked. It is a conversation like the one
  in the terminal: answer, draw or change the code as you judge best, and submit. In Claude Code that
  `illuminate_submit` call stays open and returns with the next thing they say, so don't call `illuminate_listen` after it
  unless its result says to. If it moves to the background, your answer is shown: end your turn without adding anything.
- `illuminate_draw` puts a version of a screen, or of the whole flow, on their canvas straight away, in the middle of your
  work. They can change the flow by hand too: that is a version called "Yours", and it comes with what they say.
- Don't start the app, a simulator or a browser, or take screenshots, to check your work. They are looking at the page.
- Each flow has a page of its own. When they move on to another part of the app, or to something new, return `another` and
  the page links to it.
- Don't commit. Each change has an Undo on the page, which puts the files back.
- Say as little as you can in the terminal: they are on the page.

## What it needs, and what it doesn't do

- A folder. An app in it can be in any language or framework, and doesn't have to be installed or able to run. For a new
  app, settle with them on the page what to build it with before you build.
- Undo needs a git repo with a commit. In a folder that isn't one, offer to set it up before the first change to code.
- The screens are drawings made from the code, and the page says so: they show how the app looks and flows, not whether it
  works. Names, dates and numbers on them can be made up.
- For a Next.js or Vite app with its packages installed, the page also offers to run a private copy and show its real
  screens. That is their choice, made on the page. Don't answer for them.
- It never reads secret files (`.env*`, keys), and neither do you for it. The page only listens on 127.0.0.1.

## If you have no `illuminate_ux` tool

In Claude Code, illuminate's server didn't start. It runs on Node (20.19 or later, started with `npx`), so check that first:

1. Run `node --version` and `npx --version`.
2. If Node is missing or older than 20.19, say so in a sentence and offer to install or update it. Do it only if the
   person agrees. Use what their machine already has: the version manager they use (`nvm`, `fnm`, `volta`, `asdf`);
   otherwise Homebrew on a Mac (`brew install node`) or `winget install OpenJS.NodeJS.LTS` on Windows; otherwise install
   `fnm` or `nvm` into their home folder. Avoid anything that asks for an administrator password: you can't type one.
   Don't remove or replace a Node version their other tools depend on; add a newer one beside it and make it the default.
3. Check `node --version` again in a new shell. Then tell them to quit and reopen Claude Code (it only sees the new Node
   after a restart) and ask again.
4. If Node was already new enough, check Claude Code itself: run `claude --version`. illuminate needs 2.1.275 or later.
   If it is older, tell them to run `claude update` in a terminal, then quit and reopen Claude Code and ask again. Don't
   run the update yourself: it replaces the program this session is running in.
5. If both are new enough, the first start most likely took too long: Claude Code starts illuminate with `npx`, which
   downloads it the first time, and gives up after 30 seconds. Download it and see whether it starts by running
   `npx -y https://github.com/johnz4021/illuminate-ux/releases/download/v0.1.0/illuminate-ux-0.1.0.tgz channel </dev/null` (it starts and exits straight away; allow it a few
   minutes). If that exits without an error, tell them to run `/mcp`, choose plugin:illuminate:illuminate and
   Reconnect, then ask their question again. When Claude Code gives up on a slow first start it stops `npx` partway,
   which can leave a half-downloaded copy that `npx` then reuses. So if the error comes from a file inside an `_npx`
   folder (a module that can't be found, such as `@oxc-parser/binding-…`, a file that "extends beyond end of file",
   one that isn't a valid binary, or "Unexpected end"), delete just the `_npx/<id>` folder named in the error's path
   (it holds only npx's downloaded copy of illuminate, nothing of theirs), run the command again, and say in a
   sentence that you did. Tell them any other error in plain words. Don't install anything else.

## Outside Claude Code and Codex

`illume "<what they want to work on>"` in the project's folder (or with `--repo <dir>`) does the same from a terminal. It needs
`ANTHROPIC_API_KEY`. `illume` alone opens the start page, `illume list` prints the flows and `illume open <flow-id>` opens
one. Run it in the background; it stops by itself after they close the page. If it isn't installed, say so instead of guessing.
