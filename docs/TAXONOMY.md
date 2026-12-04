# Taxonomy

## Facets

A facet is a dimension you browse by. Three kinds:

| Kind | Facets | Source |
| --- | --- | --- |
| Tag facets | ELEMENTS, MATERIALITY, TYPES, SPACES, DRAWINGS AND MEDIA, STYLES, IDEAS, LOCATIONS, and your own | `tags` rows (seeded from `seed/taxonomy.toml`) |
| Entity facets | ARCHITECTS, PHOTOGRAPHERS, BUILDINGS, CITIES, COUNTRIES, COLLECTIONS | `people`, `projects`, `collections` |
| Derived facets | DECADE, ORIENTATION, HAS BOXES, STATUS | calculated at query time, read only |

Facet fields: `key`, `name` (shown uppercase), `sort_order`, `is_system`, `hierarchical`, `applies_to` (`asset`, `region`, `project`, `any`), `show_in_index`, `color` (a token name, used for element groups).

## Default tags

`seed/taxonomy.toml` holds the full list (≈ 420 tags). Hierarchical facets have groups (Structure, Roof, …) whose children are the tags. Groups are tags too: a filter on `element:structure` matches every child.

ELEMENTS groups carry a color token (`--al-group-structure`, `--al-group-roof`, …) used for box outlines in the viewer overlay.

## Seed keys

Every seeded tag has a stable `seed_key`:
- hierarchical: `<facet>.<group-slug>.<tag-slug>`, e.g. `elements.structure.beam`; the group itself is `elements.structure`
- flat: `<facet>.<tag-slug>`, e.g. `styles.brutalism`

Slug: transliterate to ASCII, lowercase, `&` → `and`, every run of other characters → `-`, trim dashes. `Double-skin facade` → `double-skin-facade`, `ETFE` → `etfe`.

A tag moved to another group keeps its whole old key with `{ name, seed_key }` (D-133): Airport under Transportation is still `types.infrastructure-and-landscape.airport`. The upgrade then moves the existing tag, with everything tagged with it, instead of adding a second Airport, and the starter catalog's references still resolve.

Tags you create have no seed key.

## Hierarchy

`tags.parent_id` forms a tree per facet. A closure table `tag_closure(ancestor_id, descendant_id, depth)` is maintained in the same transaction as every tag insert, move, merge, or delete (D-015). A filter on a tag matches the tag and all its descendants.

## Inheritance (calculated at query time; no copied rows)

- An **asset** inherits from its works (a building, or anything else: see `projects.kind`): the work's tags (`project_tags`), its credits (architects, artists, designers), city, country, year, status.
- A **box** (region) inherits everything from its asset, plus its own `region_tags`.
- The info panel shows direct tags and inherited tags in two styles and names the source ("from Therme Vals").

Query semantics: `material:stone` matches an asset with Stone directly, an asset whose building has Stone, and (in snip results) a box tagged Stone or whose asset matches.

Free text also counts tags that carry the word in their name or an alias: `arch` finds Arch and Ornamental arch, while `element:arch` is exact. Inside a field, `,` means either and `+` means both: `element:arch+ceiling`.

## Seed upgrade rules

The seed has a `version`. The database stores the applied seed version and, per seeded tag, a `seed_hash` of the seeded fields (name, parent seed key, aliases, sort order, color).

On start, if the seed version is newer than the applied one:
1. **New seed tags** (seed key not in the database, and not in `seed_tombstones`): inserted.
2. **Unchanged seed tags** (row exists and its current fields hash to the stored `seed_hash`): updated to the new seed values, `seed_hash` refreshed.
3. **Tags you changed** (current hash ≠ stored `seed_hash`): left alone.
4. **Tags you deleted**: the delete writes the seed key to `seed_tombstones`; the upgrade never re-adds them.
5. Seed tags removed from the file are left in place (your tags may reference them).

A backup is taken before the upgrade. The same rules apply to seeded facets.

## Your own tags and facets

- Rename, hide, merge (with undo), move under another parent, add aliases, color, delete (you choose what happens to tagged items).
- Add facets ("Office projects", "Client"), order them, show or hide them in the index, set `applies_to`.

## Keyword import

XMP `dc:subject` and `lr:hierarchicalSubject` keywords are read on scan. `keyword_mappings` maps a keyword to a tag. Mapped keywords become `asset_tags` with source `xmp_import`. Unmapped keywords are listed in Settings → Keywords for mapping.
