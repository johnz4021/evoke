# <img src="docs/images/logo.svg" alt="" width="38" align="absmiddle"> Evoke

Work on how your app looks and flows, on its own screens, with Claude Code beside you.

Name a part of your app ("signing up", "checkout") and it opens in your browser as a flow of its real screens, drawn from
your code: your colours, fonts, spacing and words. Point at something and say what bothers you. Claude answers, draws
versions to choose from, or changes the code, and the screens change with it. Your app doesn't have to be running.

Nothing there yet? Say what you have in mind and it starts from an empty canvas.

![The screens of a small booking app as a flow, left to right, with a conversation beside them](docs/images/flow.png)

*A small demo app (a pottery studio's bookings). Every screen here was drawn by Claude from the app's code.*

It's for people who build with agents and care how the result feels to use. It is early: [tell me](https://github.com/johnz4021/evoke/issues)
what gets in your way.

## As a skill, without a server

*Early, and only on this branch.* The same page as a private artifact on claude.ai: nothing to install but a folder, and not only
for apps. Anything that goes step by step can be worked on this way: an app's screens, a data or AI pipeline, a process. Claude
Code draws it from your project, you point and say what should be different, and it answers there while your session is open.

```
git clone --depth 1 --branch skill https://github.com/johnz4021/evoke.git evoke-skill
mkdir -p ~/.claude/skills && cp -R evoke-skill/skill/evoke ~/.claude/skills/evoke
```

Start Claude Code in your project and type `/evoke` with what you want to work on. It needs a Claude account whose Claude Code can make artifacts.
What is drawn goes to claude.ai, private to you until you share it. Pictures can't be attached on the page yet. If you have
the plugin below as well, its skill is `/evoke:evoke`.

[`skill/evoke`](skill/evoke) is all of it: what Claude is told (`SKILL.md`, `frames.md`) and the built page (`page/`).

## Install the plugin

You need [Claude Code](https://claude.com/claude-code) (2.1.275 or later) and [Node](https://nodejs.org) (20.19 or later). It
has been used on macOS; Linux should work too, and Windows hasn't been tried. There's no account and no API key: it works
through your own Claude Code session, and counts towards your plan like any Claude Code work.

**1.** In a terminal, add the plugin:

```
claude plugin install evoke --marketplace johnz4021/evoke
```

**2.** Then download the part it runs. This takes up to a minute, once, and exits by itself. Don't skip it: Claude Code only
waits 30 seconds for a plugin to start, which can be too short for a first download.

```
npx -y https://github.com/johnz4021/evoke/releases/download/v0.3.1/evoke-0.3.1.tgz channel </dev/null
```

**3.** Quit Claude Code if it's open, and start it in your app's folder:

```
cd your-app
claude
```

**4.** Type:

```
/evoke
```

A page opens and asks what you want to work on. You can also say it straight away: `/evoke signing up`.

> **Tried this when it was called illuminate-ux?** Remove that first: `claude plugin uninstall illuminate@illuminate-ux`. Evoke
> brings your flows along the first time you open each project.

Would you rather have Claude do it? Paste this into Claude Code:

```
Install Evoke for me by following https://raw.githubusercontent.com/johnz4021/evoke/main/INSTALL.md
```

Something not working? See [If it doesn't work](INSTALL.md#if-it-doesnt-work).

## Your first five minutes

1. **Run `/evoke` with one part of your app**, the smaller the better. The page opens in your browser. Claude takes a
   minute or two to find the screens, then draws them one after another. You can look around meanwhile.
2. **Ask something vague**, like "this feels cold" or "is it clear what to do here?". Claude's reply links to what it means:
   the canvas goes there and outlines it.
3. **Open a screen** by clicking it, click the part you mean, and say what should be different.
4. **Look at your code.** What you agreed on is really there. Every change has an **Undo** on the page.

Leave the Claude Code session open while you work: it is the one answering.

## What you can do

### Talk about it, and point

Click a screen to open it, then anything on it: a button, a line of text, a picture. It goes with your next message, so
"make this quieter" is enough. Claude decides what fits, as it would in your terminal: an answer, a drawing, or the
change itself. You can add to what it's doing while it works.

The purple links in a reply show you what it means. Here, *Hand-Built Mugs* was clicked:

![The canvas zoomed in on the first screen, with one of its classes outlined](docs/images/point.png)

### Show it a picture

Paste a picture, drop it anywhere on the page, or press the picture button next to **Send**. It can be something to go by
("make it feel like this": another app, a sketch on paper) or something to use ("this is our logo"). You can also start a
new flow with one. PNG, JPG, GIF, WebP and SVG work, up to 10 MB each.

### Compare versions before anything is built

Ask what something could be and Claude draws versions in the screen's own place. Flip between them, push back ("this
one, but quieter"), and press **Go with this one** when it's right. Until then your code isn't touched.

![One screen opened, with two versions to flip between and the button to go with one](docs/images/versions.png)

### Change the flow itself

Ask "could this be shorter?" and Claude can draw the whole flow another way. What's new is dashed, and what goes is faint
underneath.

You can change it yourself too, and that becomes a version called **Yours**:

- Drag a screen to another place.
- Press **×** to take out a screen or an arrow.
- Pull the **→** on a screen's right side to another screen to connect them.

For anything else, press **+** where you mean and say it there: "ask if they're bringing a friend", "do we need this step?",
"people drop off here". Pull a **→** into empty space to say what happens if people go another way.

To talk about several screens at once, **Shift-click** them, or hold Shift and drag a box around them: "make these one",
"this part drags".

Flip between **Now**, **Yours** and Claude's versions, ask about any of them ("like mine, but shorter"), and press **Go with
this one** to have it built. After that you see the flow as it is now.

### Start something new

Click the flow's name at the top, then **New flow**, and say what you want to work on. If your app has it, you get its
screens. If it doesn't ("let people give a class as a gift"), Claude draws a first version of it in your app's look, for
you to push against.

It works in an empty folder too: describe the app you have in mind, and Claude draws its screens and a look for them.
Nothing is built until you press **Go with this one**.

### Find your way around

The flow reads left to right. Each column is one step further into the app, other paths run below the main one, and
dotted arrows go back. Two fingers move the canvas and a pinch zooms. On an open screen, the screens before and after it are
on its left and right.

## Good to know

- **Which apps:** any whose code is on your machine. Tried on React Native (Expo), SwiftUI and web apps. Not tried yet: Flutter,
  Android and desktop apps.
- **The screens are drawings, not screenshots.** They come close, but they show how the app looks and flows, not whether
  it works. Names, dates and numbers on them can be made up. Evoke looks up the words in your code and says which
  it couldn't find.
- **It changes your code** when you ask for a change or press **Go with this one**. Undo needs a git repo with at least one commit, and works
  until you stop Evoke.
- **Privacy:** the page runs on your own machine and only your machine can open it. Claude Code reads your code as it always
  does, and Evoke sends it nowhere else. Claude is told to leave secret files (`.env`, keys) alone.
- **What it saves:** the flow, its drawings and the pictures you attach, in `.evoke/` in your project. Add it to `.gitignore` if you don't want it
  in git.
- **Claude Code only, for now.** Codex isn't supported here yet.

## Updating

```
claude plugin marketplace update evoke
claude plugin update evoke@evoke
```

Then do steps 2 and 3 of [Install the plugin](#install-the-plugin) again (the link in step 2 changes with each version).

## More

- [How it works, and running it from a checkout](docs/details.md)

MIT licensed.
