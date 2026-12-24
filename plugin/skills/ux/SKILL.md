---
name: ux
description: Open a page for working on how this app looks and flows. It shows the app's own screens, really run with sample data, in the order people go through them; the person clicks a screen to change what is on it, and drags, adds or takes out screens, and the screens update as you build. Use when the user wants to see or rework the UX of an existing web app ("let me work on the sign-up flow", "show me the screens of checkout", "redesign onboarding"). For how the code works, use illuminate instead.
---

# illuminate: the design page

The person works on their app's design without switching between you and the browser: they see its real screens as a
flow, point at what they want different, and watch the screens change.

## How to run it

**When they say which part of the app** ("booking a class", "sign-up"): call `illuminate_ux` with that, in their words.

**When they don't** (`/illuminate:ux` on its own): look quickly at what the app is (its routes or pages folder, the
README) and ask which part they want to work on, offering up to four of its real flows in the app's own words ("Signing
up", "Booking a class"). In Claude Code, ask with AskUserQuestion; in Codex, list them in a short message. Then call
`illuminate_ux`.

It opens the page and hands you work as requests, like `illuminate_map` does: first the flow to draw, then sample data
for the screens, then whatever they ask for on the page. Do each one and `illuminate_submit` it. When a result holds no
request, call `illuminate_listen` in Claude Code and leave it running. In Codex, pass the chat's UUID
(`printenv CODEX_THREAD_ID`) as `thread_id` and the absolute project path as `repo`.

## While they work

- A change on a screen is asked for one at a time and is meant to be quick: make it, submit, listen again.
- Don't start the app, open a browser or take screenshots to check your work. illuminate runs a private copy and
  pictures the screens again as you save files; they are looking at it.
- Don't commit. Each change has an Undo on the page, which puts the files back.
- Say as little as you can in the terminal: they are on the page.

## What it needs, and what it doesn't do

- A Next.js or Vite app with its packages installed, and Chrome, Edge, Brave or Chromium on this machine. Otherwise the
  page shows rough drawings of the screens. Undo needs a git repo with a commit.
- The first time, the page asks them whether illuminate may run a private copy of the app. Don't answer for them.
- The screens show sample data, so they show how the app looks and flows, not whether its servers work.
- It changes an app that exists. It doesn't design one from nothing.
- If you have no `illuminate_ux` tool, the illuminate you have is older than this skill, or its server didn't start: the
  illuminate skill says what to check. Outside Claude Code and Codex: `illume ux "<part of the app>"`.
