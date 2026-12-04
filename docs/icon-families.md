# Icon families

A Vector Generator prompt that asks for a *set* — `icon set`, `icon sheet`,
`icon family`, `icon pack`, or `24 icons` — can ship two ways. Without a size it
draws the illustrated mark set the tool has always produced. With a size of 12,
24, 50 or 100 it draws an **icon family**: one subject pool, one stroke weight,
one lattice, and a sheet that stays inside the export budgets.

```
prompt ──► iconSheetPrompt ──► iconFamilySize ──► iconFamilyPools ──► composeIconFamily
             (is it a set?)      (snap to a rung)    (which subjects?)    (grid, glyphs, budgets)
```

## The library

`ICON_GLYPHS` holds 192 marks in 11 subject pools (`ui`, `commerce`, `weather`,
`media`, `nature`, `travel`, `food`, `home`, `fitness`, `science`, `animal`).
Every glyph is drawn through one pen, `makeIconPen(cx, cy, half)`, which offers
lines, rings, ovals, arcs, rounded boxes, hearts, stars and spokes in a
**±1 optical box**: the pen never sees pixels, so a glyph scales from a 12-icon
sheet to a 100-icon sheet without changing shape, and the sheet supplies the
weight.

Two rules the library is held to, both checked in `scripts/qa/iconset.mjs`:

- every pool carries at least 12 glyphs, because a themed 12-icon sheet drawn
  from an 8-glyph pool would have to import eight unrelated subjects to fill it;
- every glyph carries line work and fills at least 0.4 of its box. A filled blob
  with no outline has no stroke weight, so it cannot sit in a monoline family;
  a mark drawn too small turns the sheet into confetti.

## Grid, furniture, budgets

`composeIconFamily` divides the count into the squarest `rows × columns` that
multiply back to it (12 → 3 columns × 4 rows, 50 → 10 × 5, 100 → 10 × 10), then
sizes one cell so the sheet fits the artboard with a margin. Glyph half-size is
`cell × 0.3` and the stroke is `half × 0.13`, so weight scales with the cell and
a dense sheet does not turn solid.

Furniture follows the count. Up to 24 icons each glyph gets its own plate and
frame, which costs 48 extra layers and still leaves a 24-icon sheet at 77 paths.
Above 24 the keyline is merged into a single `Icon grid` path: 100 separate
frames plus 100 plates would be 200 furniture layers on top of the ink, against
a 260-path ceiling, while the merged sheet ships at 128 paths. The merged path is
itself the reason 100 is the top rung — a hundred rectangles are 500 anchors,
and the per-path ceiling is 600, so a 150-icon sheet would breach it on the grid
alone before a single glyph was drawn.

## Which subjects a prompt gets

`iconFamilyPools` matches subject words in the prompt and returns the matched
pool first, then the pools that pair with it (`fitness` also draws `media` and
`ui`). Selection is pool-priority, not library order: a fitness sheet leads with
fitness marks, and related pools only top it up when the named pool runs short.

A re-roll steps an offset through the selection list. When the named pool alone
can fill the sheet, the offset steps *inside* that pool, so the family stays
themed and the alternates differ by arrangement — the seller picks a layout, not
a different subject. When the pool is too small for the promised count the
offset steps through the combined list and the family broadens.

## Controls

The Vector Generator shows a **Family size** select (Single artwork / 12 / 24 /
50 / 100) only while the prompt reads as an icon sheet; the choice is forwarded
as `iconCount` through `runVectorPipeline` and survives a reload with the rest
of the form. A number typed into the prompt snaps to the nearest rung, so
`30 glyphs` ships a 24, and the control beats the prompt when both are set.

## Tests

`scripts/qa/iconset.mjs` (part of `npm test`) checks the library invariants, the
routing of four family prompts and three non-family prompts, the grid arithmetic
and lattice spacing of every rung, one ink colour and one stroke weight across a
family, centring and cell overrun per glyph, the path/contour/node/speck budgets
at all four sizes, themed selection and re-roll behaviour, and rasterises a 12
and a 100 icon sheet to confirm every cell holds solid ink — measured with the
page colour off, because a background rect is opaque and would report every cell
as drawn.
