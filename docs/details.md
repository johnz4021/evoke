# illuminate-ux: the details

The [README](../README.md) covers installing and using it. This page is the rest.

## How it works

1. **Finding the screens.** Claude reads the code and writes down the part you named as a flow: the screens, what people do to
   get from one to the next, and the ways that branch off. A plain program checks each of them against the code.
   If the app doesn't have it yet, the flow starts empty and Claude draws a first version of it instead.
2. **Drawing them.** Claude draws each screen from its code, a few at a time, as HTML with your app's colours, fonts, sizes and
   words. The drawings are shown in a frame that can't run anything or load anything from the internet. illuminate looks up the
   words on them in your code, and a drawing lists the ones it can't find.
3. **Talking.** What you say goes to the Claude Code session that opened the page, with the screen you had open, what you
   clicked and which version you were looking at. Claude decides whether to answer, draw or change the code. No rules
   here decide that for it.
4. **Keeping up.** When code is changed, the drawings that look different are made again. When the code of a screen was changed
   somewhere else, its drawing says it is out of date and can be drawn again.

For a Next.js or Vite app with its packages installed (and Chrome, Edge, Brave or Chromium), it can also run a private copy of
the app and show its real screens instead. It asks first, and your `.env` files aren't copied.

## While Claude works

- **Say more.** Type in the box: Claude hears it after the step it's on.
- **Stop.** Claude stops after the step it's on. What it already changed stays, with an Undo.
- **Its questions, and Claude Code's permission prompts,** show on the page as well as in your terminal. The first answer
  counts.

The page's server stops by itself a little after you close the last tab, or when you press Stop illuminate. Type
`/illuminate:ux` again and everything is still there.

## Without Claude Code

`illume "signing up"` does the same from a terminal, with an `ANTHROPIC_API_KEY`. `illume` alone opens the start page,
`illume list` prints your flows and `illume open <flow-id>` opens one. It isn't installed by the plugin: from a checkout,
`npm run illume -- "signing up" --repo ../your-app`.

## From a checkout

```
git clone https://github.com/johnz4021/illuminate-ux
cd illuminate-ux
npm install
npm run preview        # the page on a sample app, with a scripted Claude: costs nothing
PREVIEW_EMPTY=1 npm run preview   # the same in an empty project
npm run dev-plugin     # prints the command that starts Claude Code with this checkout as the plugin
npm test               # no model calls
npm run typecheck
```

| Package | What it does |
| --- | --- |
| `@illuminate/facts` | What the code says, read without a model: imports, components, routes. |
| `@illuminate/core` | The format of a flow and its drawings, the checker, and reading the repo without ever reading secrets. |
| `@illuminate/server` | The requests to Claude, the page's state, the local server, and the `illume` command. |
| `@illuminate/viewer` | The page in the browser. |

## Releases

It isn't on npm. The plugin comes from this repo, and the server it starts is a file on the repo's
[releases](https://github.com/johnz4021/illuminate-ux/releases), which `npx` downloads the first time (about 1.5 MB, plus a code
parser for your platform).
