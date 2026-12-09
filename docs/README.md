# Project website: how to edit

The site lives in this `docs/` folder on the `website` branch.

## Where the text goes

Each section of the page is one file in `content/`:

| File | Section |
|---|---|
| `00-header.md` | Title, tagline, team names |
| `01-problem.md` | Problem statement |
| `02-user-research.md` | User research and participant quotes |
| `03-sketches.md` | Sketches and storyboards |
| `04-prototypes.md` | Parallel prototypes side by side |
| `05-design-goals.md` | Design goals |
| `06-demo-video.md` | Demo video |
| `07-usability.md` | Usability test findings |

Write in normal Markdown: `**bold**`, `- bullet`, `### Subheading`, `[link](https://...)`.

Each file has a comment at the top (`<!-- ... -->`) saying what the assignment asks for
in that section. Comments don't appear on the page.

**Placeholders:** the dashed orange boxes are `<p class="todo">…</p>` lines. Delete the
whole line and write your text in its place. The footer shows how many are left.

You can edit directly on github.com: open the file, click the pencil icon, and commit to
the `website` branch.

## Images

1. Put the file in `assets/img/` (e.g. `assets/img/sketch-1.jpg`). Use lowercase names without spaces.
2. Point an `<img src="...">` at it: `src="assets/img/sketch-1.jpg"`.

Phone photos are often 5+ MB, so shrink them before adding (under ~1 MB each is plenty).

## Snippets

Some sections use small HTML blocks for layout. Copy and paste them. Markdown formatting
does **not** work inside these blocks, so use `<strong>` instead of `**`.

**Participant quote**
```html
<figure class="quote">
  <blockquote>What they said.</blockquote>
  <figcaption>P3, casual player</figcaption>
</figure>
```

**Image grid** (click an image to enlarge it). Use `class="gallery wide"` for one full-width image per row.
```html
<div class="gallery">
  <figure>
    <img src="assets/img/sketch-1.jpg" alt="Sketch of the lobby">
    <figcaption>Early lobby sketch</figcaption>
  </figure>
</div>
```

**Prototype card.** Add `chosen` to the class to give it the gold "Chosen" badge.
```html
<div class="proto chosen">
  <img src="assets/img/proto-b.png" alt="Prototype B">
  <h4>Prototype B: name</h4>
  <p>Description.</p>
</div>
```

**Design goal.** `data-status` is `met`, `partial` or `not-met`.
```html
<div class="goal" data-status="partial">
  <h4>Goal name</h4>
  <p>Description.</p>
</div>
```

**Video.** Paste a YouTube link or ID.
```html
<div class="video" data-youtube="https://youtu.be/XXXXXXXXXXX"></div>
```

## Preview on your computer

From the repo root:

```
python -m http.server 8000 -d docs
```

Then open <http://localhost:8000>. Refresh the browser after saving a file.
Opening `index.html` by double-clicking it **won't work**; it needs the server.

## Adding or reordering sections

Edit the `SECTIONS` list at the top of `assets/site.js`.
