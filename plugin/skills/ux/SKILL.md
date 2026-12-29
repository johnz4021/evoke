---
name: ux
description: Open a page for working on how this app looks and flows. It shows the app's own screens, drawn from its code, in the order people go through them; the person talks with you beside them, points at things on a screen, and compares versions of a screen or of the whole flow, and the screens update as you change the code. Something the app doesn't have yet, or an app that doesn't exist yet, starts on an empty canvas there. Use when the user wants to see, rework or design the UX of an app of any kind: mobile (React Native, SwiftUI, Flutter, Android), web or desktop ("let me work on the sign-up flow", "show me the screens of checkout", "design a referral flow", "I have an idea for an app"). For how the code works, use illuminate instead.
---

# illuminate: the design page

The person works on their app's design without switching between you and the app: they see its screens as a flow,
drawn from the code, talk with you about them, look at versions you draw, and watch the screens change.

## How to run it

**When they say what they want to work on**: call `illuminate_ux` with that, in their words. It can be a part of the app
("booking a class"), a change to one ("make sign-up shorter"), something the app doesn't have yet ("let people invite a
friend") or a whole new app. Don't work out first which it is: the page's first request has you look.

**When they don't** (`/illuminate:ux` on its own): call `illuminate_ux` without `what`. The page shows the flows they have
and asks them what they want to work on, so don't ask in the terminal. In Claude Code, call `illuminate_listen` then: what
they type comes to you as a request.

It opens the page and hands you work as requests, like `illuminate_map` does: first the flow, then the screens to draw
from their code a few at a time, then whatever they ask for on the page. Do each one and `illuminate_submit` it. When a result holds no
request, call `illuminate_listen` in Claude Code and leave it running. In Codex, pass the chat's UUID
(`printenv CODEX_THREAD_ID`) as `thread_id` and the absolute project path as `repo`.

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
- If you have no `illuminate_ux` tool, the illuminate you have is older than this skill, or its server didn't start: the
  illuminate skill says what to check. Outside Claude Code and Codex: `illume ux "<part of the app>"`.
