# Changelog

## 0.4.0 (2026-12-31)
- Art has its own half of the library. A switch in the top bar shows Architecture, Art, or Both on every screen. A work of art has a medium, dimensions and the museum that holds it, and Medium, Subject and Movements are new lists for it (D-169).
- New art is cropped to the piece: the wall and the room around it are left out wherever the image is shown. In the viewer, Whole photo (P) shows the room and Crop (C) sets the frame by hand. The photo itself is not changed (D-170).
- Link your own Claude in Settings with an API key, and it says which work a photo shows. Sure answers are filed, the others wait in the Inbox as suggestions (D-171).
- Or add Archilog to your Claude app, and ask it to identify your images on the plan you already have (D-172).
- Import photos from a memory card: pick them, say Art or Architecture, and Archilog moves them to your folder for it once each copy is checked. When the work is known, the photo gets its name and goes in a folder for the work. You set the names in Settings, New images (D-173).

## 0.3.0 (2026-12-30)
- Types has a Signs and billboards group for works that are themselves signs: Sign, with Storefront, Roadside, Rooftop and Gateway sign and Marquee, and Billboard, with Digital billboard (D-167).
- Building is an element, for buildings not prominent enough to name (D-166).

## 0.2.0 (2026-12-21)
- Archilog is installed by downloading and opening `Archilog-Setup.exe` from the GitHub releases page (D-165). Installed copies update themselves from there (D-160).
- New tags for street photos, wear, planting, building parts and photo conditions (D-162). Graffiti, Advertisement and signs are in a new Elements group, Signs and street art (D-164).
- Setting an image as an element asks which one, and its caption shows the name. The Details atlas shows these images beside snips. Images set as elements before go back to the Inbox once, to be sorted again (D-163).
- Images of no named work are called Elements instead of Anonymous; `is:element` finds them (D-161).
- Elements opens as fixed-width columns (lists, values, a group's values, picked) and no longer spans the window (D-155).
- Removed helper subtitles that said nothing needed, in the Details panel, page headers, Insights, and Settings (D-156).
- Removed the measure tool from the viewer: its button, the M key, and the scale prompt (D-157).
- A work's cover has a pencil, left of the filter, that opens Edit work (D-158).
