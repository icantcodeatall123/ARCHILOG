# Untested changes

Changes are committed and installed right after each edit without a test run (D-084). This file lists everything that has gone in since the last `pnpm check` that passed, so that when the suite does run, it is clear what each failure belongs to and what to check by hand.

- **Last full pass:** 2026-12-21, on the commit before this note. 89 frontend tests and all 217 Rust tests passed, with fmt, clippy, typecheck, lint, bindings, a debug build and the smoke start. It covered D-156 to D-165, with seed version 7. The release workflow (D-160, D-165) runs only on GitHub and is not part of it.
- **When to ask for a run:** after about five entries here, or straight away for a change to data safety (roots, `read_only.rs`), the database schema or migrations, the scan, or the updater.
- **After a passing run:** empty the list below and update the last full pass.

## Since the last full pass

D-169 to D-173 (art, framing, the linked Claude, importing) were built and tested on Linux: the web tests, typecheck, lint, fmt, clippy, the Rust tests and the real app. On a GitHub Windows machine (2026-12-31) the Rust tests ran and the app started. Two tests failed there, both in `heif.rs`, because the HEIC codec does not start on that machine. A library made by 0.3.0 was opened with the new version and kept all its data. `pnpm check` was not run on a PC.

D-174 (a library opens whichever line endings the build had) ran on this PC: the store tests, and the release build on a copy of the real library. `pnpm check` was not run.

Only Windows can show these:

- **Memory cards** (`cards.rs`): a real card shows up within three seconds with its name and letter, and goes when it is taken out; an empty reader gives no error box; a camera or a USB stick with a DCIM folder; a card with thousands of photos.
- **Filing** (`filing.rs`): move and copy from a FAT or exFAT card; a write-protected card; a card pulled out halfway; a photo open in Photoshop when its work is set; the import folder on another drive and in OneDrive; a name over 260 characters with its folders.
- **The API key** (`keychain.rs`): saved in and removed from Credential Manager, still there after a restart, gone after Unlink.
- **A real answer** from the Claude API with a real key: the cost question, a painting, a building, a photo that shows no work, a key without credit. Only a stand-in server was used so far.
- **The Claude app**: Add to Claude opens the install question; the tools list and save; `plinth.exe mcp` shows no window; an update still installs while the extension is on.
- **The import screen** on a slow card: thumbnails while scrolling, a range over hundreds of photos.
- An existing library after migration 0010 and seed version 10: everything is in Architecture, and nothing else changed.

On Linux `identity.rs`'s `new_rename_move_copy_edit_delete` fails now and then (8 of 120 runs), with and without this change.

D-181 (premium, switched off): the server's tests, the page's tests and the Rust tests against the real server code passed on Linux, with stand-ins for Google and Stripe. The server also started on Cloudflare's own runtime with its database. Not tried: a real Google account, a real Stripe payment, the browser coming back on Windows and macOS, and the link in Credential Manager and the Mac's Keychain. It can only be tried once the accounts exist. In this build, check that Settings has no Premium page and that the list in Settings scrolls in a small window.

D-176 to D-179 (the Mac version). On GitHub's machines (2026-12-31) the Mac app was built for both chips and started on both, every Rust and interface test passed, and pictures were taken of the library, a work, the viewer, Settings, Insights, the command palette, dark mode, full screen, the menus and the install window; dragging the window, a double click on its bar, and a window larger than the screen were tried too. The Windows app was built, passed the same tests but the two in `heif.rs`, and started. Nobody has used it on a real Mac yet. Only a real Mac can show these:

- **The map.** It loaded and drew on GitHub's Mac, but that machine shows no WebGL drawing at all, not even a plain red square, so nobody has seen it.
- **First start**: the message about an app Apple does not know, and Open Anyway in System Settings → Privacy & Security (gone once the app is notarized).
- **Permissions**: macOS asks once before the first read of Pictures, Documents, Desktop, an external drive and a network drive, with the text of `Info.plist`; after No, the folder is offline and the app says so.
- **Memory cards** (`cards.rs`): a card shows up and goes, as on Windows; moving photos off a FAT or exFAT card; ejecting the card after.
- **iCloud Drive** with Optimize Mac Storage: files that are not downloaded stay in the cloud during a scan, and download only when the folder allows it.
- **Keychain** (`keychain.rs`): the API key is saved, still there after a restart, gone after Unlink. Without a paid signature macOS asks again after an update.
- **The updater** (`update.rs`): a newer release installs with Restart to update, from Applications and from an account that is not an administrator.
- **The Claude app**: Add to Claude opens the install question in Claude for Mac, and its tools answer.
- **Trackpad and keys**: pinch in the viewer and on the map, two-finger pan, ⌘ hints, ⌘[ and ⌘], the menu bar, full screen on a screen with a notch, a second screen with another scale.
- **Large folders**: memory and speed on the real library, on Apple silicon and on Intel.
- **A library from the PC**: copy `library.db`, press Find folder… on each folder, and everything is linked again. A test does this with a made-up library.

## Tests worth writing

The suite passes, but these behaviours have no test of their own yet:

- Edit work: the year and name are saved; a start year after the finish year is refused; delete leaves the images with no work (D-098).
- Back is disabled on the first page; a person renamed in Settings shows the new name; the filter narrows both lists (D-099).
- A click on a name in a caption opens the library filtered by it and leaves the selection alone (D-100, D-119).
- Opening the last cover leaves its row at the top, with the page taller than its content (D-103).
- The country list's top five follow the counts; a person with "USA" opens as United States (D-104).
- `usePlaceText` borrows a state from another work in the same city; `workFacts` order (D-106).
- Edit work and Edit person appear only when the filter is exactly one work or one person (D-119).
- The tray's box is tested by position (`layout.test.ts`); its growing and shrinking (`grid/Tray.tsx`) is not (D-120).
- A card's menu acts on the whole selection when the card is part of it, and on the card alone when it is not (D-121).
- The Index page (`IndexScreen.tsx`), the atlas and the timeline have no screen test; the map's box drawing and cluster photos (`BuildingMap.tsx`) run only in a real WebGL map (D-135, D-138 to D-140).
- The viewer's palette opens the library by a color; a color filter shows its swatch (D-141).
- Look up's suggested types are added on save; a work's tags are added and removed in Edit work (D-136).

## A test that is sensitive to load

`Annotator.test.tsx` "stays light with 300 boxes" times 200 pointer moves and expects under 2000 ms. With the whole suite running it took 2027 ms once and failed; it passed three times alone and on the next full run. If it fails by a few percent, run it again before looking for a slowdown.

## Still to check by hand in the installed app

The suite passed, but these were only seen in the browser preview, which runs on sample data:

- The tray's box (D-120) on real photos: a cover at the far right with one or two images (the box sits tight under it), a cover in the middle, the first cover, a work with many rows; the box growing out of the cover and shrinking back into it at each; opening one cover while another tray is closing; dark mode.
- Show only and Close on a cover: over a bright photo and a dark one; that neither starts a drag.
- The library filtered by a work, a person, a place and a tag (D-119): from a cover, the index, the palette, the map, the viewer's details and the tag manager; Edit work and Edit person there on the real database.
- Box selection and arrow keys inside an open tray.
- The side rails (D-114) and the caret colour in dark mode.
- The library loads grouped by work (the new sort runs a window function in the bundled SQLite).
- Works as covers on a real library: a work with thousands of images, many works, Esc from far down a long tray, the slide to the top when a low cover opens, reduced motion, the uniform grid view inside a tray.
- The strong ease-out (D-107) by eye: covers, the viewer's open and zoom-to-fit, panels and popovers, the page title's move between screens.
- The hover (D-109) across a busy grid (no flicker at row edges), on a selected card, while dragging a card, in dark mode and with reduced motion.
- The larger small text (D-110): long names in the sidebar and Settings rows truncate cleanly; the viewer's details panel at its narrowest; the command palette and menus.
- Counts in the sidebar at four digits.
- Renaming a work (search, covers and the map follow the new name); deleting a work with images; deleting a person who is still credited (D-098, D-099).
- A click on a link inside a card does not start a drag or change the selection; two cities of the same name (D-100).
- Alt+Left and the mouse's back button (D-099).
- The country list's top five on the real library (D-104).
- The viewer's bar under the image at a narrow window, and with a toast or the tag popover near the bottom.
- Settings, Unused People and Works: deleting a real unused person and a real unused work, and that someone credited only as a photographer is not listed.
- The jobs indicator appearing in the top bar during a scan, now that it is hidden when idle.
- Look up (D-082) against live Wikidata.
- A kind of work typed by hand (not one of the listed kinds) in the sidebar and on a cover.
- Unslop pass: Insights and the sidebar's empty values (D-122): Insights on the real library (many decades, many years taken, long names in the lists, a facet with no values), at a narrow window and in dark mode; the Inbox sidebar.
- Spacing is a 4 px grid (D-123): every screen at the smallest window (1000 x 640) with the window buttons in the top bar, and during a scan when the jobs indicator is there too; the viewer's bar and details panel; dialogs with long content (edit work, the team editor); 125% and 100% display scaling.
- One red line; raised counts on covers; the search field clears (D-124): the tray's line against the open cover's and a selected image's at 100% and 125% scaling, in dark mode; the arrow against the first image of a tray; focus on a field, a button and a link with the keyboard; the clear button with a long query and with the suggestions open; a plain work name of two words.
- A quick switch between light and dark (D-125): the sweep in WebView2 with real photos on screen, at 100% and 125% scaling and with the interface scale changed in Settings; the setting is saved and comes back after a restart; the viewer stays black; Ctrl+Shift+L does nothing unwanted in WebView2.
- "Make the whole photo a snip" is removed (D-128): a photo that already has a whole-photo snip: it is listed as "Whole photo", has no outline, does not block drawing, and can be deleted.
- Look up in Edit work (D-129): Look up against live Wikidata from Edit work; saving a found work with no team adds the people; a work that has a team keeps it; the map position moves; a long dialog at the smallest window.
- The work in the image editor is changed only in Edit work (D-132, replaces D-130): the heading line at the panel's narrowest with a long kind name; Edit work then Edit team adds a person and the card shows it.
- The Index, arranged by question (D-135): Places on the real library (US states, regions elsewhere, a city typed with its state); the rail at the smallest window; the Index page with a long Elements list; narrowing over a search with many results; dark mode.
- A work's tags in Edit work, and types from Look up (D-136): Look up against live Wikidata on a station, a museum, a church and a bridge; the suggested types are right and are added on Save; tags added in the dialog show on the work's images.
- Facts on a filtered work or person; more from; firm members (D-137): the strip on a work with several authors and no place; On the map flies to the work on a cold start; Safdie Architects with Moshe Safdie as a member, and the strip on each; More by on a work by two people.
- The details atlas (D-138): the atlas on a library with hundreds of snips (speed of the grouped search); a snip tagged two elements; the Group menu's Element on the library.
- The timeline (D-139): a library spanning centuries (many empty decades); two works of one name; an architect's timeline from their facts line; dark mode.
- Search an area; photos on clusters (D-140): drawing over the floating panel; letting go outside the window; a box across the date line in the Pacific; cluster photos after zooming and panning a lot (markers added and removed); dark mode; reduced motion.
- Design pass (D-143): the top bar at the smallest window with the window buttons, during a scan (the jobs indicator) and with an update waiting; a very long group in the Index (taller than a column); a work and a person with the same name; the timeline and the decade strip on a library that spans centuries; dark mode.
- Title image (D-144): on a work with many images, on the timeline and the map; undo of a title image from the Edit menu; a work whose title image is later removed from the library.
- Arranging the sidebar (D-145): the arrangement after a restart; a facet you make later (it starts off, at the end).
- Colors set by hand (D-146): the first start (migration 0007 clears the old palettes; seed version 5 adds Color); colors on a selection in bulk edit, partly set (the dashed ring); a color on a snip; a card dropped on a color in the sidebar; the Color section absent until a color is set. The blank cards under a search: open and close the viewer a few times and watch for cards that stay empty.
- Counts on the baseline; no left sidebar; Elements picks (D-147): counts in every place at the smallest window; Elements with a long list of picks (the chips row wraps); a search typed by hand, then Elements (its filters start picked); Ctrl+Enter.
- Elements: all values or only those in use (D-148): the choice after closing and reopening Elements, and after a restart; In use over a search (only that search's values); a picked value with no images in this search stays listed.
- Inbox only when it has images; Settings as a gear; a new light and dark icon (D-149): triage the inbox to empty and see Inbox leave the bar; Ctrl+3 then shows the empty inbox; the gear in dark mode.
- Remove from library by right-click (D-150): Undo from the toast and from the Edit menu; a right-click on a card outside the selection removes only that card.
- Prominent architecture (D-151): the first start (migration 0008); a work marked prominent, then undone from the Edit menu; export and import of a prominent work.
- The prominent medal: the guide's gold seal, top left (D-151): the seal over a dark photo and a bright one; hovering a title image's card (the checkbox beside the seal); dark mode.
- Quick tags on the keys 1 to 9 (D-152): 1 again on images that all have the tag (it comes off); a mixed selection (the dashed ring); Settings → Tags → Quick tags (order, remove); keys while typing in search (ignored); in the real app the change event also refreshes results, so check that the images stay after 1, 2, 3.
- Nicknames for works; images of no named work (D-153, D-154): the first start (migration 0009); a nicknamed work found by its full name in search; a work's place moved on the map keeps its nickname; undo of No named work; export and import of both.
- Elements as columns (D-155): the real library (long lists: the letters down the edge, a very long group); the panel at the smallest window with all four columns; the hover preview beside the panel, and at a window too narrow for it; a pick made under a group with a long name; light and dark.
- D-160: online updates from GitHub releases. Clippy and the update and read-only tests pass; the frontend, the smoke start and a real release were not run. Check after the first two releases: the first tag's workflow run publishes an installer, a `.sig` and `latest.json`; a copy of the first release, started with the second published, shows Update ready with its notes, and Restart to update installs it and starts again; offline, the app starts as before. Also check that `pnpm push:update` still shows Update ready and wins over an online update.
- D-161: Anonymous is called Elements. Check by hand: Set as an element and its undo in the Details panel; the caption, the Elements cover grouped by work, and its Show only; Element images in the Elements menu; `is:element` and `is:anonymous` give the same images.
- D-162: Graffiti and Advertisement styles, seed version 6. Check that both are listed under Styles after the update, on a library that already had seed version 5.
- D-162, more tags: ivy and the suggested list. Check they are listed after the update, including the groups Surface and wear and Light and weather.
- D-163: an element says which one. Changes library data at the first start (the reset). Check by hand: Set as an element with one image and with a selection; making a new element in the picker; one undo; the name in the caption, list and viewer; the Details atlas with images beside snips; the old elements back in the Inbox.
- D-164: the D-162 tags rearranged, seed version 7. Check on a library that already had seed version 6: Signs and street art is an Elements group; Graffiti and Advertisement are gone from Styles and what was tagged with them now has the element tags; Wear and repair, Photo conditions and Interventions and condition are the new group names; Demolition and Under construction are gone.
- D-165: the release workflow publishes `Plinth-Setup.exe` and writes the install steps on the release page. It only runs on GitHub. Check on the first release: the README's download link gives the installer, it installs on a PC without Plinth, and the notes in the app's Update ready have no install steps.
- D-156: helper subtitles removed. Typecheck, lint and the 93 frontend tests pass. Check by hand that the Details panel, Insights, Settings and the page headers keep their spacing with the lines gone.
- D-157: the measure tool removed from the viewer. Typecheck, lint and the 88 frontend tests pass (the 5 length tests went with `lib/length.ts`); Rust and the smoke start were not run, and no Rust changed. Check by hand that the viewer bar closes up where Measure was, and that M does nothing.
- D-158: the pencil on a work's cover opens Edit work. Check by hand that it shows on hover, left of the filter, and that typing in the dialog does not move the grid's focus.
- D-159 Settings pages: typecheck, lint and the 89 frontend tests pass on the PC; `pnpm check` not run (no Rust changed). Check by hand that each rail item shows only its own section, opening at the top.
- D-166: the Building element, seed version 8. No tests run. Check that Set as an element offers Building, that the image then reads Building, and that Building looks right in the Elements menu and the atlas with nothing under it.
- D-167: the Signs and billboards types, seed version 9. The plinth-core taxonomy tests, the plinth-store tests, typecheck, lint and the 89 frontend tests pass; `pnpm check` and the app itself were not run. Check on a real library after the update: Signs and billboards is listed under Types after Transportation; a work can be tagged Billboard; the tag picker tells the two Billboards (Types and Elements) apart.
- D-168: faster release builds. Measured on GitHub in a trial workflow that built the app without the installer; the app from it was not started. Check that Release cache passes on `main` after the merge, and on the next release that the rust-cache step says "Restored from cache key", that the release is out in about 6 minutes, and that the installed update starts.
- D-175: updates and releases move to the public `plinth-releases` repo. Only a real release can show it. Check on the first one: the release, `Plinth-Setup.exe` and `latest.json` are in `plinth-releases`; this repo's latest release has a `latest.json` whose address points there; an installed 0.4.0 updates. On the release after that: the updated copy updates again, now from the new repo.
- D-182: the app is called Plinth. The workspace tests pass on Windows (except the two HEIC ones, whose codec the GitHub machine lacks), and there an installed 0.4.1 build updated to a Plinth build with its library kept. Check on the first release with it: an installed 0.4.1 updates, opens the same library, is listed once in Installed apps and has one shortcut; a linked Claude key still works; after adding it again, the Claude app reaches the library.
- D-180: the new logo and app icon. Typecheck, lint and the frontend tests pass, and the top bar was looked at in light and dark at 100, 150 and 200 percent in browser mode. Not seen in the installed app: check the icon on the desktop, the taskbar, the Start menu and the installer. Windows can show the old red square until its icon cache is refreshed.
- D-183: the premium locks, the 500 image limit and gifts, all switched off. The server, scanner, premium and frontend tests pass. Check by hand in a build without `SERVER`: nothing is locked and a folder of more than 500 images comes in whole. With the stand-in server (`docs/PREMIUM.md`): the locked screens, the note about images left out, and the rest coming in after the payment; on Windows and on a Mac.
