# Microstock submission rules

The Metadata Generator writes one authored record per image and then renders it
per portal. The acceptance rules below live in `src/engine/metadata.ts` as
exported constants, are applied by both writers, and are reported by
`inspectMetadata` — the same six rules the uploader sees as chips on the result
card.

```
image + notes ──► generateLocalMetadata ─┐
                                         ├─► fitLength ─► authored result ─► inspectMetadata
model reply ────► metadataFromReply ─────┘        (6 rules, shown as chips)      │
                                                                                 ▼
                                                                       buildPlatformOutput
                                                                       (per-portal trimming)
```

## The six rules

| Rule | Window | Why |
| --- | --- | --- |
| Keyword count | exactly 50 | the largest common requirement; short sets lose search surface |
| Title length | 35–100 characters | under 35 ranks poorly, over 100 is refused |
| Description | 80–240 characters | a sentence, not a caption fragment |
| Long-tail mix | ≥ 8 multi-word phrases | single-word tags collide with everything |
| No duplicates | 0 repeats | portals reject repeated tags |
| Category | member of `STOCK_CATEGORIES` | free text cannot be filed |

`fitLength` cuts at a word boundary rather than mid-phrase and tops a short
sentence up with clauses that are still news — a clause whose words the sentence
already carries is skipped, so the top-up never restates the palette or the
framing it is describing.

`bestCategory` snaps a model's free-text category to the taxonomy: the model's
own wording scores triple, each returned keyword once, with plurals stemmed and
connectives (`and`, `for`, `the`, `with`) dropped, because those words appear in
the taxonomy itself and would otherwise match everything.

## Authored versus rendered

The chips judge the authored record, not a platform rendering. `src/lib/platforms.ts`
still trims for portals with tighter limits (iStock 50 characters, Vecteezy 100)
and drops the title entirely for Shutterstock, which asks for a description only.
Switching platform therefore must not change a pass into a fail.

## Tests

`scripts/qa/microstock.mjs` covers the rules with negative controls — each rule
has to refuse a payload that breaks only it — plus eleven local-engine and twelve
AI-reply cases, and asserts that its fixtures really violate the rule they are
meant to catch.
