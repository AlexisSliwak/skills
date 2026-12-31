# References a player can recognize

For a generated app start with [the local media contract](adapter.md#attach-local-visuals). Bind each file to its reviewed subject, keep disclosures separate and test both the visible element and network requests. Use a game-specific viewer when the baseline gallery cannot convey the decision.


Treat [spoiler protection](spoilers.md#surfaces-to-protect) as a boundary before mounting media. Apply it to the current action too. In Guided, surface a reviewed subject photo alongside the action as soon as it is safe. Review the entire frame including the HUD, captions, surroundings, reusable thumbnails and zoomed-out view. Gate the sensitive parts, such as linked scenes, solutions, full frames with unsafe backgrounds, footage and source titles. Remember explicit panel choices independently and mount protected content only when approved.

A person should be able to compare the screen in their hand with the one in front of them. Plan media when researching individual checks, before coding the cards. Attach assets to stable subject and action IDs. Reuse a verified item record in the loadout, pickup, recipe, map result and upgrade order.

## Subject first

| Target | Lead image | Useful next images |
| --- | --- | --- |
| Physical pickup | Actual object, ground glow or identifiable bundle, framed with one recognizable landmark | Wider view, approach from previous stop, in-game location and floor |
| Inventory, weapon, accessory, upgrade | Correct item on character, inventory icon or named reward panel in that edition | Where to get it, smith or menu, required materials, comparison to similar items |
| Enemy or boss | Correct encounter and variant, no title-card collage | Approach, telegraph, safe response or interrupt, reward separately |
| Puzzle, switch, door | The mechanism or container the player must find | Ordered individual targets, vantage point, solved state, map |
| Skill or combo | Actual skill panel or move | Setup, timing cue and short input demonstration matching the chosen layout |
| Quest | NPC, exact interactable or checkpoint within this phase | Next turn, decision consequence and return point |
| Achievement | Platform badge and individual requirement imagery | Relevant step links and optional demonstration of unusual conditions |
| Abstract or randomized goal | Relevant interface showing what the player will see | How to interpret it, alternate outcomes and the field to verify |

For identical icons, label each variant and where to distinguish it. For procedural locations show recognizers and search patterns. For rolled rewards identify the pool and what may change. For missing media, find another source, use the actual pickup location or entry panel explicitly labeled for what it depicts, and disclose any remaining gap. Never claim an inaccurate photo depicts an item. Avoid generic banners, recycled box art, video thumbnails whose printed label contradicts the target, or unverified synthetic gameplay.

Verify that each image or clip matches the [current variant](contexts.md). Swap the asset with the mechanics, route, source or platform when appearances or actions differ. A spoiler-safe generic fallback should never imply precise location evidence. Footage with edits or skips needs a separate [timing review](timing.md#2-construct-a-baseline) before informing estimates.

## Asset contract

- Maintain original source page, author when known, license/use constraints, platform, edition, alt text, role, subject, in-page order, optional short tip and optional subject focus. Prefer user-supplied, first-party or licensed material. Verify redistribution rights before publishing. Keep the guide personal and local unless authorized. Keep attribution reachable in context and in Credits.
- Store stills locally. Preserve the unmodified full image. Associate normalized x/y percentages and a magnification with a small subject. Clamp to the frame. Inspect actual cards at portrait widths. Offer Full shot and Close-up on focused images. Include a scrollable original-size zoom, unambiguous Previous and Next, keyboard arrows, swipe with vertical scroll protection, Escape and visible close with focus restored. Label the filmstrip by role. Map opens that exact step’s map. Hide it when no map exists.
- Precompute small WebP previews with Sharp or another installed image pipeline in a cached Docker build stage. Bound workers, avoid enlarging small originals, respect image orientation, and preserve alpha. Use previews for lists, lazy-load offscreen items, prioritize the next photo only, keep dimensions stable, and fall back to the original on failure. In-game icons use contain. Avoid incorrect crops on non-widescreen sources and check portrait and landscape.
- Real game footage should open at the useful action. For each clip store creator, stable video ID or permitted local path, role, label, nonnegative start and exclusive end in seconds, and source duration. Verify the title, embeddability, creator cues, difficulty and actual context. Distinguish a chapter walkthrough from a short action demo. Separate location, fight, build and technique when useful. State variation such as NG+ explicitly. Do not silently send several different steps to the beginning of one long video.
- Load remote media only after an explicit watch action. Use privacy-enhanced embeds on an allowlist with an accurate referrer, start and end, a labeled timestamped direct fallback and no autoplay with audio. Online sources are optional. No data, photo, routing or write path may require them. Do not download or rehost protected streams. Package permitted local MP4/WebM, captions, concise GIF or reduced-motion still and plain instructions for reusable timing concepts. Keep illustrative material clearly labeled. Never show mismatched controller diagrams after a remap.
- Hide future media, thumbnails, alt text, embeds, labels and source titles in spoiler mode. No passive external requests, tracking pixels, arbitrary URL embeds or CSS backgrounds from outside the app.

## Read and compare while playing

- Offer **Read steps** alongside a demonstration. Reuse reviewed captions where available, preserving the original order, or provide [written steps in the catalog](adapter.md#attach-local-visuals). Keep the text usable with the video unavailable and without starting a download. Check that retrying a clip keeps the instructions visible and gives keyboard focus back to the player. Apply the same disclosure and control-layout rules to the instructions and the movie.
- Let a player enlarge an approved photo from the current action and return to their place with one close. Keep a written route and an observable finish cue available when the image fails. Offer **Retry** for the missing photo. Keep the caption, tip, other usable photos and exit available. Switching layouts must keep the already loaded reference.
- On a compact card, keep short directions, last chances and alternate pickup instructions in full. End any preview at a sentence boundary.
- For long instructions, preserve complete sentences and the original order, including warnings and the final action. Let a player highlight a line and return to it after inspecting a photo. Keep that place in the open reader only and clear it when the text changes. Format only the [approved copy](spoilers.md#interaction-contract) for that view. A name, a hint or a displayed image never grants a solution.
- When two or more approved frames help distinguish a subject, offer **Compare photos** in the enlarged view. Keep the chosen frame fixed. Stack the pair on a narrow portrait screen and place them side by side when there is room. Give each frame a role, number, caption, independent zoom and pan. A swipe on the unzoomed second frame or a role picker can change the comparison. Skip the fixed frame. Hide redundant navigation when there is just one alternative.
- Keep keyboard panning available on either zoomed frame. Allow a keyboard user to change frames even while zoomed, for example with Page Up and Page Down. Preserve native keys on a selection control. Return to the original frame and pan after comparing. Rotation, switching views, highlighting a line and closing the viewer have no effect on the timer, route or save.
- Check a one-frame preview, two frames and a longer sequence with a map. Confirm that comparison cannot expose covered roles, counts, labels or requests. Load a second full image only on demand. Revoke media permission from another device with both frames open, including a change within the same protection mode. Remove both enlarged frames and leave the permitted guide usable. Test the [full session](player-workflows.md#rehearse-across-boundaries) with an unavailable image, reduced motion and a keyboard.

## Show mechanics instead of a generic cover

If several controls or passive nodes share a skill tree, store one verified board with the center and radius of each node. Highlight only the active subject using a separate overlay that scales with the photo. Check the mark in the focused view, full shot and zoom. Keep the unobscured original. For a timed move include the input sequence, required rank, target position, what success looks like, a useful clip or local lesson and the next skill or modifier only when relevant. For long chapters, keep short sub-clips where the exact action is verified and visibly label broader coverage as a chapter. Never imply a cue has been watched if only its metadata was verified.

Use [interactive maps](map.md) for map registration, layers, clusters, gestures, control states and evidence-safe handoff between a gallery and its location.

## Equipment, menus and repeated objects

Show a named item receipt or a legible inventory close-up first for equipment. If two items share a menu, center each on its own row. A skill tree needs one identifiable node per move. Store per-node positions in normalized coordinates, mark the intended node without obscuring the symbol, and let the user see the unmarked original. Avoid unrelated menu text in descriptions. Cross-check the default gesture and input translation for each supported device.

For identical containers or environmental pickups use the actual approach, object, local map pin and a nearby landmark as available. For a procedural or randomized reward show an identified example and describe the symbol, menu location, conditions and success text that distinguish this item. Label reference art or an example honestly. Never represent one image as proof of a different item. Record unresolved visual gaps. Keep timing and location hints usable without a video.

## Release checks

Verify every path, byte signature, decode, provenance URL, focus bound, caption, photo index and clip interval. Reject duplicate slots within a gallery and maps classified as subjects. Use temporary contact sheets of rendered cards to check the entire corpus. Review small targets at actual phone size. Test first, middle and last examples in each category, missing originals, weak connectivity, remapped controls, touch, keyboard, spoiler mode, direct link timestamps, player failure and back navigation. Keep test-only sheets and downloaded source pages out of the installable bundle. Record the difference between reference checks, mock network tests, and successfully viewed footage.
