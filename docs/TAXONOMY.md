# Taxonomy

## Facets

A facet is a dimension you browse by. Three kinds:

| Kind | Facets | Source |
| --- | --- | --- |
| Tag facets | ELEMENTS, MATERIALITY, TYPES, SPACES, DRAWINGS AND MEDIA, STYLES, IDEAS, COLOR (set by hand, D-146), LOCATIONS, for art MEDIUM, SUBJECT and MOVEMENTS (D-169), and your own | `tags` rows (seeded from `seed/taxonomy.toml`) |
| Entity facets | ARCHITECTS, PHOTOGRAPHERS, BUILDINGS, CITIES, COUNTRIES, MUSEUMS (where a work of art is held), COLLECTIONS | `people`, `projects`, `collections` |
| Derived facets | DECADE, ORIENTATION, HAS BOXES, STATUS | calculated at query time, read only |

Facet fields: `key`, `name` (shown uppercase), `sort_order`, `is_system`, `hierarchical`, `applies_to` (`asset`, `region`, `project`, `any`), `show_in_index`, `color` (a token name, used for element groups).

Every image and work is art or architecture (D-169). With the switch in the top bar on one of them, the facets that belong to the other are left out: Medium, Subject, Movements and Museums are for art; Elements, Materiality, Types, Spaces and Drawings and media are for architecture; the rest are for both. A facet of the other half still shows when an image here uses it.

## Default tags

`seed/taxonomy.toml` holds the full list (441 tags in version 4). Hierarchical facets have groups (Structure, Roof, …) whose children are the tags, and a tag can have tags of its own: Window › Bay window, Stair › Spiral stair, Railing › Handrail. Groups are tags too. A filter on a tag matches everything under it: `element:window` finds bay windows, `element:structure` every structural element.

The list is kept lean on purpose (D-134): one tag per thing, variants under their parent, and no tag that only repeats another facet (a brick facade is Envelope and facade plus the material Brick, not a tag of its own). Other names for a thing are aliases, found by search and by the tag picker.

ELEMENTS groups carry a color token (`--al-group-structure`, `--al-group-roof`, …) used for box outlines in the viewer overlay.

## Seed keys

- `<facet>.<group-slug>.<tag-slug>` for every tag in a group, however deep it sits: Bay window under Window is `elements.openings.bay-window`. Nesting a tag under another in its group keeps its key.
- `{ name, key }` keeps a renamed tag's last part ("Cladding" is still `…facade-cladding-system`); `{ name, seed_key }` keeps the whole key of a tag moved to another group.

Every seeded tag has a stable `seed_key`:
- hierarchical: `<facet>.<group-slug>.<tag-slug>`, e.g. `elements.structure.beam`; the group itself is `elements.structure`
- flat: `<facet>.<tag-slug>`, e.g. `styles.brutalism`

Slug: transliterate to ASCII, lowercase, `&` → `and`, every run of other characters → `-`, trim dashes. `Double-skin facade` → `double-skin-facade`, `ETFE` → `etfe`.

A tag moved to another group keeps its whole old key with `{ name, seed_key }` (D-133): Airport under Transportation is still `types.infrastructure-and-landscape.airport`. The upgrade then moves the existing tag, with everything tagged with it, instead of adding a second Airport, and the starter catalog's references still resolve.

`{ name, seed_key }` works within one facet only: an upgrade does not change a tag's facet. A tag that moves to another facet gets a new key there, and its old key is retired into it (D-164).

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
6. **Retired seed tags** (`[[retire]]`, each with the tags that replace it): when unchanged and with no tags under them, everything tagged with one (images, snips, works) is tagged with each replacement, keyword mappings and folder rules point at the first, and the tag is deleted and tombstoned. The old name is an alias of the first replacement, so searches and saved queries for it still work. A retired tag the user changed stays as it is.
7. After an upgrade that changed anything, the free-text index is rebuilt, so new names and aliases are found.

A backup is taken before the upgrade. The same rules apply to seeded facets.

## Your own tags and facets

- Rename, hide, merge (with undo), move under another parent, add aliases, color, delete (you choose what happens to tagged items).
- Add facets ("Office projects", "Client"), order them, show or hide them in the index, set `applies_to`.

## Keyword import

XMP `dc:subject` and `lr:hierarchicalSubject` keywords are read on scan. `keyword_mappings` maps a keyword to a tag. Mapped keywords become `asset_tags` with source `xmp_import`. Unmapped keywords are listed in Settings → Keywords for mapping.
