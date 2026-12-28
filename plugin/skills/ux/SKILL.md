---
name: ux
description: Open a page for working on how this app looks and flows. It shows the app's own screens, drawn from its code, in the order people go through them; the person talks with you beside them, points at things on a screen, and compares versions of a screen or of the whole flow, and the screens update as you change the code. Use when the user wants to see or rework the UX of an existing app of any kind: mobile (React Native, SwiftUI, Flutter, Android), web or desktop ("let me work on the sign-up flow", "show me the screens of checkout", "redesign onboarding"). For how the code works, use illuminate instead.
---

# illuminate: the design page

The person works on their app's design without switching between you and the app: they see its screens as a flow,
drawn from the code, talk with you about them, look at versions you draw, and watch the screens change.

## How to run it

**When they say which part of the app** ("booking a class", "sign-up"): call `illuminate_ux` with that, in their words.

**When they don't** (`/illuminate:ux` on its own): look quickly at what the app is (its screens, routes or pages folder,
the README) and ask which part they want to work on, offering up to four of its real flows in the app's own words ("Signing
up", "Booking a class"). In Claude Code, ask with AskUserQuestion; in Codex, list them in a short message. Then call
`illuminate_ux`.

It opens the page and hands you work as requests, like `illuminate_map` does: first the flow, then the screens to draw
from their code a few at a time, then whatever they ask for on the page. Do each one and `illuminate_submit` it. When a result holds no
request, call `illuminate_listen` in Claude Code and leave it running. In Codex, pass the chat's UUID
(`printenv CODEX_THREAD_ID`) as `thread_id` and the absolute project path as `repo`.

## While they work

- What they say on the page comes to you with what they were looking at, what they pointed at, and the place in the flow they said it at or the screens they picked. It is a conversation like the one
  in the terminal: answer, draw or change the code as you judge best, submit, and listen again.
- `illuminate_draw` puts a version of a screen, or of the whole flow, on their canvas straight away, in the middle of your
  work. They can change the flow by hand too: that is a version called "Yours", and it comes with what they say.
- Don't start the app, a simulator or a browser, or take screenshots, to check your work. They are looking at the page.
- Don't commit. Each change has an Undo on the page, which puts the files back.
- Say as little as you can in the terminal: they are on the page.

## What it needs, and what it doesn't do

- Any app whose code is here, in any language or framework. It doesn't have to be installed or able to run. Undo needs a
  git repo with a commit.
- The screens are drawings made from the code, and the page says so: they show how the app looks and flows, not whether it
  works. Names, dates and numbers on them can be made up.
- For a Next.js or Vite app with its packages installed, the page also offers to run a private copy and show its real
  screens. That is their choice, made on the page. Don't answer for them.
- It changes an app that exists. It doesn't design one from nothing.
- If you have no `illuminate_ux` tool, the illuminate you have is older than this skill, or its server didn't start: the
  illuminate skill says what to check. Outside Claude Code and Codex: `illume ux "<part of the app>"`.
