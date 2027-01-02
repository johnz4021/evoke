# What the page shows, and how to draw it

Everything is a document in the artifact's database (`ArtifactData`). You write `flow/main`, `frames/*`, `replies/*`, and the first turn;
the page writes the other `turns/*` and `yours/*` (versions they made by hand), which you only read. Changing a document that exists needs
its `if_version`. Write long ones to a JSON file and pass `file_path`.

```
flow/main       { title, frame, css?, drawing?, screens, arrows, values?, at? }
  screens       [{ id, name, about?, way? }]       id: letters, digits, - and _
  arrows        [{ from, to, label?, way? }]
frames/<id>     { html, css?, script?, size?, frame?, light?, files? }        <id> is the screen's id
turns/start     { said, at, box: null, name: "" }        their words; at: now, in milliseconds, from the clock
replies/<turn>  { status: "working" | "done" | "failed", now?, reply?, ms?, files?, versions?, flows?, built? }
  versions      [{ name, screen, frame }]          another version of one screen; frame: the id of a document in frames/
  flows         [{ name, screens, arrows, values?, at?, css?, frame?, frames? }]     another version of the whole flow, whole;
                frames: { screen: frame id } for new screens whose frame isn't called the same
  built         [name]                             versions that are how the project is now
```

- `title`: what it is, in their words. `name`: as they would say it, never a component or function. `about`: a few words.
- `way`: a branch off the main path, named in plain words, on its screens and arrows. What is shared has none.
- An arrow means its first frame leads to the second or hands it something; `label` says what.
- In a `reply`, `[words](box:<id>)` points at a frame, and `(box:<id> "its text")` at a part of one. Light Markdown works.
- A version keeps its name for good. A new screen in a flow version needs a frame; the ones that stay use the frames there are.

## What to put in a frame

A frame shows the thing itself at one step, as it really is, so they can tell whether it is right. A box that only names or
describes it tells them nothing they can judge.

- What exists is shown as it is in the project: read it, copy its words exactly, don't round off or tidy. Quirks and mistakes too, and
  say where you think something is wrong. What doesn't exist yet is drawn in the project's own look.
- Where the project can work out what a frame shows, run that and show the result, rather than writing what it would probably
  say. Stand in for keys, models and anything that reaches outside or changes something.
- What you made up must not pass for theirs: say so on the frame in a few words, and put `data-sample` on it.
- `files`: the project's files it was drawn from, from its root.

**An app's screen**: `frame` on the flow is what people use it in: `phone` 393×852, `tablet` 834×1112, `browser` 1280×800,
`window` 1100×720, `terminal` 860×520. Someone who knows the app should take it for a screenshot, so work out the real numbers from its theme and
components. Shared styles go in the flow's `css`. Every browser default is taken away, so give everything its size, weight, padding
and border. On a phone leave 54px at the top and 34px at the bottom (28 and 20 on a tablet): the status bar and home indicator are
drawn there, white with `light: true`.

**Anything else**: `frame: "plain"` with `size: { width, height }`. Always give the height: what is taller is cut off. Words are 13px
or more. Tables, headings, buttons, fields and sliders have a quiet look already, light and dark. Use its variables, not colours of your
own, or it breaks in the dark: `--ink --muted --line --fill --surface --accent --soft --good --bad --warn` and `--c1` to `--c5`
(telling things apart). `aria-pressed="true"` is the picked button.

**All of them**: `html` is one outer element, without `<script>`, `on…` attributes or `vh`. Real tags (`button`, `input`, `h1`, `p`), since people point at them;
`data-part="what it is"` names anything else worth pointing at. Nothing loads from outside: icons are inline `svg`, pictures and fonts `data:` URLs, kept small.

## Something to operate

Most frames are still. Make one work where trying it tells them more than looking.

- `script` on the frame runs as a module once the HTML is there. It reaches nothing outside: no network, storage or libraries.
  Work things out by the project's real rules, so what it shows follows from what is set.
- `values` on the flow is what frames share, each with what it is now (any JSON). Set in one frame, it changes in all, and makes
  a version of theirs called "Yours"; you are told exactly what they set.
  - `evoke.on(values => { … })` runs now and after every change: draw from the values there. Keep the elements that are being typed in or dragged.
  - `evoke.set({ name: value })` changes some; `evoke.values` is what they are now. A value is replaced whole, so spread what was there.
  - Their fields can come back in another order: compare field by field, never as text.
- Values from `values` go in with `textContent` or `.value`, never as HTML.

### What they can change

Only what exists in the project as something to change: a wording, a rule, a setting, an instruction. The test: if they press "Go with
this one", would a line in the project be different? If not, it can be looked at and talked about, not edited.

- What the project produced (a transcript, a result, a model's answer, one example's contents) is never editable. Putting one right
  changes nothing the next time; what made it wrong is the thing to change.
- It needn't affect anything else: a label that only changes itself is a real edit.
- Where it does affect something shown, that follows at once. Where the page can't work the effect out (what a model would say now), what is
  shown says it is from before the change.
- Few editable parts, each one real.

### One that works

```json
{ "frame": "plain", "size": { "width": 420, "height": 150 }, "files": ["src/reminders.ts"],
  "html": "<div><h1>When the reminder goes out</h1><p><span id=\"n\"></span> hours before the class</p><input id=\"h\" type=\"range\" min=\"1\" max=\"48\" aria-label=\"Hours before\"></div>",
  "script": "const h = document.getElementById('h'), n = document.getElementById('n');\nh.addEventListener('input', () => evoke.set({ reminderHours: Number(h.value) }));\nevoke.on(v => { h.value = v.reminderHours; n.textContent = v.reminderHours; });" }
```

with `"values": { "reminderHours": 24 }` on the flow.
