# WorldInfoDrawer validation

## January 1, 2027 — compact import bar

In a populated Drawer at 320 × 568, the book list squeezed the upload bar
until 34 pixels of its contents were outside the visible area in Chromium
and 40 in WebKit. In landscape at 844 × 390 the meter itself was below the
visible area. The bar now keeps its height while the list scrolls.

The [rendering check](tests/mobile/README.md#importing-multiple-books)
pauses a real import at two of five files. It samples the painted meter
at 38% and 42% to verify the fill ends at 40%. It also checks the controls
before any interaction can scroll them into view, including all three
result buttons with 22-pixel text and four different outcomes.

The progress and cancellation scenarios passed on seven touch layouts and
one desktop layout in each of Chromium and WebKit, for 32 distinct checks.
The 320 × 568 and 844 × 390 layouts had zero overflow in both engines.
The [phone walkthrough](tests/mobile/README.md#importing-books-on-a-phone)
shows the meter, a pending decision, the summary and the per-file review.
In a separate check at 390 × 420 the summary fit even with 24-pixel text.

Chromium's forced-colors emulation exposed a blank meter despite the
correct count. The bar now uses the system foreground for both the fill
and outline against the system background in this mode. The pixel check
passed again in all eight Chromium layouts with both normal and forced
colors, and in three WebKit layouts with normal colors. All 276 Node
tests passed. These checks used emulated mobile viewports and synthetic
data, with no physical phone or live library involved.

## January 1, 2027 — importing several lorebooks

The [import walkthrough](tests/mobile/README.md#importing-books-on-a-phone)
uses the Drawer running in a disposable SillyTavern 1.20.1 profile. All
books, assignments and chat text in these checks were synthetic.

- Node 26.2.0 passed all 276 Drawer tests with
  `node --experimental-vm-modules --test tests/*.test.mjs`. The
  [15 import tests](tests/book-import.test.mjs) include an initial run of
  six existing books followed by seven new ones. The new books finished
  while the first decision was pending. In a separate 100-file selection,
  cancelling with four uploads in flight left the other 96 files unread.
- The [browser checks](tests/mobile/book-imports.spec.mjs) used the actual
  Drawer controls and the host's import endpoint. They read books back from
  the server, counted requests and reloaded the page to check placement.
  They covered two individual replacement prompts, including over chat,
  duplicate versions, invalid files, retries, pending edits and a single
  Agnai conversion. One check discarded the response after the server
  accepted the upload. Retry recognized the saved data and sent no second
  write. A separate check held four upload requests open together and
  cancelled the remaining three.
- The [assignment check](tests/mobile/verify-primary-assignments.mjs)
  replaced two hidden books with Hide Primary Lorebooks enabled. Both
  stayed in the same folder. The primary and additional character, chat and
  persona links remained in the saved data and in all four native pickers
  after a reload.

Playwright 1.64.0 passed 72 distinct import cases. The 12 scenarios ran in
Chromium at 320 × 568, 390 × 844 and 1440 × 1000, and in WebKit at
390 × 844, 844 × 390 and 1440 × 1000. The latest runs also passed 18
related checks for moving books, Tools, Entry Manager and primary visibility.
A separate two-book folder export imported through **Import Folder** in
both engines at 390 × 844 using its single-file picker.

An early test closed the page before SillyTavern saved the restored global
selection. This left the sample book active for the next visibility check.
The test now waits for the server to confirm the original selection. The
activation test passed again on all six layouts. The visibility check passed
immediately after it on all four touch layouts with a fresh profile.

Playwright checks that the browser requests multiple selection and supplies
the files directly. The [Android device check](tests/mobile/README.md#importing-multiple-books)
still requires a physical phone and its file provider.

## December 29, 2026 — moving several books to one folder

These checks used disposable SillyTavern 1.20.1 profiles, synthetic books
and Hide Primary Lorebooks `e276599`. The
[walkthrough](tests/mobile/README.md#moving-books-on-desktop-and-mobile)
shows the selection controls, review and partial failure on both layouts.

- Node 26.2.0 passed 261 Drawer tests and 6 companion tests with
  `node --experimental-vm-modules --test tests/*.test.mjs`. The new tests
  cover ordered ranges and counts with 5,000 books, exact names, interrupted
  searches, visibility changes while a save is queued, and reconciliation.
  The Drawer can skip processing its own saved payload during a batch.
  An unrelated edit, a mixed batch or a change in library membership still
  goes through the normal update path.
- The browser cases use the actual folder, search and visibility controls.
  They check that selecting, reviewing and cancelling leave the books alone.
  The save tests count requests and compare the stored book with its original
  data after a reload. Only the folder changes. They cover books already in
  the destination, rejected folder creation, deleted destinations, an entry
  draft, and a book that becomes primary while a different save is pending.
- The separate [assignment check](tests/mobile/verify-primary-assignments.mjs)
  used SillyTavern's native primary and additional character, chat and persona
  pickers. It moved the two assigned books to a new folder, checked all four
  assignments on the server and reopened each picker after a reload.
  The test restored the synthetic persona's previous setting.

The final [Playwright 1.64.0 suite](tests/mobile/README.md#reproducing-the-checks)
covered 646 distinct cases. The 15 new cases ran on seven touch viewports
and a 1440 × 1000 desktop in each engine, for 240 cases. One hides the
companion from extension discovery and starts without any folders. The
remaining 406 cover existing Drawer, Entry Manager and integration behavior.

The parallel run passed 323/323 in Chromium and 321/323 in WebKit, with
no skips or automatic retries. At 390 × 420 WebKit timed out waiting to
tap **Select book** in the retry test, before any book was saved. At
390 × 844 the collapsed-book navigation assertions passed but the error
check caught a host `/api/settings/save` failure. Each affected file ran
separately on its original profile with unchanged source, assertions and
timeouts. The 15 book move cases and eight performance regression cases
all passed in isolation, covering both failures.

### Layout and draft checks

The first browser run exposed a brief horizontal overflow on rotation.
The desktop divider retains its inline width until its debounced resize
runs. Selection mode now fits the mobile panel immediately. The breakpoint
test also measures the bar with simulated 320 and 1,160 pixel divider widths.
At 610 × 320 it checks the range prompt with 23 pixel text. A separate
Chromium and WebKit check sampled 14 widths from 320 to 1,440 pixels with
the selection bar set to 15, 20, 23 and 28 pixel text. No buttons overlapped,
the count fit, and the list retained at least 44 pixels of height. On a
short screen the bar can scroll to keep a book within reach.

An earlier draft test assumed that a debounced autosave could not finish
before the assertion. The current test holds the actual request, checks that
the draft stays open and that stored data is unchanged, then releases the
request and checks that exactly one title edit saved with the same metadata.

### Failure handling

The browser test interrupts one `/api/worldinfo/edit` request. SillyTavern
has already cached the proposed data at that point. The Drawer invalidates
that cache entry and reloads the affected book. The picker keeps the failed
book checked and retry sends just that book. A visibility change can prevent
a queued save up to submission. It cannot recall a request already sent.

SillyTavern 1.20.1's `saveWorldInfo` rejects on a network failure. Its
`_save` helper does not check the HTTP response status before announcing
the update. A server error that resolves through this API as a successful
save cannot trigger the retry prompt. The extension uses the host API
and does not perform a second network read for every successful save.

A separate run with Hide Primary Lorebooks absent selected all 1,000
synthetic books on desktop and on an emulated phone. Both runs opened
and cancelled the review, preserved the expanded books and restored the
visible entry rows without a book write or another read.

The touch runs emulate viewports and input. They do not measure physical
phones or native keyboards. See the [timing results](PERFORMANCE.md)
for the separate comparison with `ee84634`.

## December 28, 2026 — mobile browsing, editing and Entry Manager

The changes use the existing 1,000 CSS pixel breakpoint. Testing used
disposable SillyTavern 1.20.1 profiles with synthetic books, no personal
data and no model requests. The comparison build was `72470e4`. Hide
Primary Lorebooks stayed at `e276599`.

- Node 26.2.0 passed 252 Drawer tests and 6 companion tests. Run
  `node --experimental-vm-modules --test tests/*.test.mjs` in each checkout.
  New checks cover filtered range selection, transfer refusal and rollback,
  tapping a deferred Move control and sharing one viewport measurement
  across 500 virtual lists. A separate test interrupts a 500-book expansion
  with a collapse and a new filter. The interrupted pass must leave the
  newer scope intact.
- The [Playwright 1.64.0 matrix](tests/mobile/README.md) ran 406 distinct
  cases over seven viewports per engine. They cover portrait, landscape,
  a shortened viewport and a tablet. Tests also cross the 1,000/1,001 pixel
  breakpoint with an open menu or sheet. No cases were skipped or retried
  automatically. WebKit passed 203/203 and Chromium passed 202/203 on the
  full run. The editor assertions passed at 390 × 420, but the network check
  caught `ERR_NO_BUFFER_SPACE` loading the host's `/css/solid.min.css`.
  All 20 cases for that viewport passed in isolation with the same build,
  profile, tests and network checks.
- In two additional WebKit runs, opening UID 999 in a 1,000-entry book
  immediately after resizing from 390 × 844 to 1440 × 1000 kept the last
  row visible after layout settled. Each run finished with 38 mounted rows.
- The separate assignment check selected hidden primary books using the
  native primary character, additional character, chat and persona menus.
  It checked saved data and reopened all four pickers after reloading.
- [Before and after screenshots](tests/mobile/README.md) compare the same
  synthetic book at 390 × 844. Additional visual checks covered 320 × 568,
  390 × 420, 610 × 392, 844 × 390 and the 1440 × 1000 desktop layout.
  [Paired timings](PERFORMANCE.md) cover the 4,000-entry fixtures.

An earlier run exposed two sources of interference between tests. The
setup page could start a delayed settings write during reload. Hiding
tabs could also affect later tests using that profile. Setup now cancels
the pending settings write on the disposable seed page and flushes
fixture changes. The hidden-tabs test restores the controls, saves and
verifies them after reload. Runtime and request errors still fail checks
apart from the [documented host exceptions](tests/mobile/helpers.mjs)
and deliberate save rejections.

### Browsing and selection

Tests check persistent search, clearing, tab visibility, temporary rendering
overrides, focus return, dismissal, scroll retention, book and folder menus
and creating an entry. Touch Range follows the filtered order, including
entries outside the rendered window.
Earlier hidden selections survive. The tests check hidden totals, cancel and
confirm, same-book Copy, one-write Delete, cross-book Move, rollback and retry.
A live primary visibility change removes unavailable destinations and clears
a selection if its source becomes hidden.

### Writing and saving

Tests expand all four sections, inspect the native fields, change order,
check the summary and open Additional Matching Sources.
They exercise Focus, Back, a failed save, a dirty draft through drawer close
and rotation, guarded direct navigation and recovery. Repeated Back taps
show one inline warning.

### Entry Manager

Tests pan both axes, check the sticky heading and entry against actual hit
targets and verify the first strategy picker fits at 320 pixels. They cover
partial selection, bulk edits across offscreen rows, retaining unapplied
fields when switching layouts, Find, touch Move, keyboard actions, first
interactions with deferred cells and drag scrolling.

### Scope and limits

Browser emulation uses touch events and synthetic changes to the visual
viewport. It does not cover real device keyboards, notches, OS gestures
or device-specific screen readers. Failure tests reject a network request
and exercise the errors surfaced by SillyTavern's save API. The extension
continues to rely on the host to report failed writes.

## December 27, 2026 — large lists and direct entry navigation

Tested the virtualization changes against the `c74a072` checkout with Hide
Primary Lorebooks `e276599`. The browser checks used synthetic data on isolated
SillyTavern 1.20.1 profiles, Playwright 1.64.0, Chromium and WebKit. The mobile
viewports are emulated. No personal lorebooks or model providers were used.

- Node 26.2.0 passed 246 Drawer tests and 6 companion tests. From each checkout
  run `node --experimental-vm-modules --test tests/*.test.mjs`.
- All 218 distinct cases in the [browser suite](tests/mobile/README.md) have
  passing results across the main run and focused rechecks, 109 per engine.
  The first pass had 211 of 212 successes. A row click could be lost when an
  inline save replaced the entry map during editor construction. A click now
  gets one retry while the same book and navigation still own the request.
  Both engines passed the repeated switch and editor sequence.
- Focused checks added six cases across the two engines. The settings test
  waits for the host's debounced save and checks Auto after reload. The
  variable-height test measures the scroll anchor. The multi-book test
  withholds intersection callbacks and requires a destination row within
  two animation frames of each large scroll. Both engines passed each check.
- A separate persistence check selected hidden primary lorebooks in the
  character, additional character, chat and persona menus. It verified stored
  data and reopened all four menus after a reload.

**Entry Manager** uses the complete logical scope for offscreen selections,
bulk writes, filters, custom order and UID remaps. The 1,000-entry fixtures
check the last UID by identity, drag across the mounted range, renumber
overlapping IDs and verify changes by reading back the book. Other checks
cover crossing the Auto threshold in both directions, editing before deferred
controls appear, retaining a focused draft while scrolling and restoring a
specific button on Escape. Growing a row above the viewport by 125 pixels
preserved the current row's position within 3 pixels and retained horizontal
scroll in both engines.

**Expanded books and navigation** have checks for combined demand, hidden
search matches, Shift-selection across evicted rows, host updates, collapse,
temporary Full mode and mobile Back. Tests also cover UID zero, a superseding
jump, a deleted editor owner, draft protection, clean-editor reuse and hidden
primary entries. A hidden direct jump must leave the filtered list intact.

See [performance measurements](PERFORMANCE.md) for the timing methodology and
the cost of returning to rows that have been released.

## December 24, 2026 — shared primary lorebook visibility

The control build was Drawer `1b03834` with the six loading changes and
[Hide Primary Lorebooks 1.0.2](https://github.com/xyzzy121/SillyTavern-HidePrimaryLorebooks/commit/e9dcf2cba16b1a21b47466b673665eface473e6f).
The updated pair was Drawer `3a616ea` (2.4.0) and
[Hide Primary Lorebooks 1.1.0](https://github.com/xyzzy121/SillyTavern-HidePrimaryLorebooks/commit/e2765992b1f9f6a553f755093dffd289f4299e33).
Tests used separate SillyTavern 1.20.1 profiles on loopback, synthetic data,
Node 26.2.0 and Playwright 1.64.0. No live installation or model was used.
The control and candidate included the full extension trees. The served
candidate files were checked against the source by SHA-256.

**Folder safety.** With the control build, opening a two-book folder in
Entry Manager and switching from All Books to All Active and back changed
the row count from 34 to 0 to **62**. A probability edit reached an outside
book. Repeating the same action with the fix returned to 34. Both members
read back as 36 and the outside book stayed at 100. With the larger member
hidden, the browser test went from 34 to 2 to 0 to 2. The unapplied value
survived, no visibility change wrote a book and Apply sent one request for
the eligible two-entry book. Revealing the hidden book restored 34 rows.

**Assignments.** The two extensions worked independently, in both
mixed-version combinations and together. On mobile Chromium the
[assignment check](tests/mobile/verify-primary-assignments.mjs) selected
hidden primary books in the character primary, character additional, chat
and persona pickers. It verified all four values on the server, reloaded
the page, reopened the pickers and restored the previous synthetic persona.
An early repeat selected an option while the character dialog was opening,
before SillyTavern attached its save handler. The check now waits for the
opening animation and the successful character edit response.

**Automated checks.** All 225 Drawer and six companion Node tests passed.
The tests cover both extension startup orders, exact name matching, shared
ownership, cancellation, direct navigation to UID 0, dirty editors, folder
membership changes, empty scopes, filtered rows, queued saves and recovery
after a rejected save. Both manifests parsed, all 107 JavaScript modules
passed syntax checks and both Git diffs passed whitespace checks.

**Browser results.** All 196 distinct cases have a passing result across
the original runs and explicit reruns. The [browser instructions](tests/mobile/README.md)
list the viewport and project selections. The original 188 cases used
seven mobile sizes in Chromium and WebKit. Eight integration cases added
mobile and desktop controls, including Select2. Browser emulation does
not establish timings or input behavior on a physical phone.

| Run | Passed | Failed |
| --- | ---: | ---: |
| Original regression matrix | 156 | 32 |
| Explicit reruns and new integration cases | 49 | 1 |
| Final manager, loading and integration cases at 390 × 844 and desktop | 26 | 0 |
| Remaining WebKit folder picker case at 360 × 800 | 1 | 0 |
| Total attempts | 232 | 33 |

Initial failures included early interactions during startup, reloads with
pending host requests and a close followed immediately by a reopen. The
helpers wait for host readiness, Drawer initialization and completed
transitions. Synthetic entries supply the host's character filter array so
fixture migration cannot trigger an unrelated save. No automatic retries
were used.

The WebKit rerun uncovered a real bulk edit display bug. The server saved
the requested position but an offscreen cell still displayed its previous
value. A host update replaced cached entry objects during a batched UI
refresh. The fix checks object identity before writing, then reads current
values for surviving rows when refreshing controls. A deterministic Node
test replaces the entry map after 200 rows. The original browser assertion
passed on both engines in the final run.

## October 15, 2026 — upstream adoption and mobile context menus

Reviewed upstream `328f26d`, `176ca1c`, and `0db1a3c` against fork `60f62f5`.
The accepted changes were adapted to the fork's deferred rendering and save
ownership rather than replacing its renderer. They include entry-toggle
accessibility, structural Collapse All reconciliation, guarded reordering,
attached editor labels, the sticky manager tab dock, and gated Moonlit margins.
The six Browser tabs and saved preferences remain intact. The upstream toolbar
redesign, hardcoded sticky Entry column, fixed Select2 heights, mobile wrapping
relaxations, and manifest downgrade were omitted.

Lorebook and folder context menus now use native buttons and measured viewport
placement. The popup scrolls within the visual viewport, consumes only backdrop
clicks, keeps native Book Sort interaction open, contains keyboard focus, and
releases listeners and its observer on close. Actions close before invoking the
existing handlers; later callbacks cannot override destination focus. Menu and
adjacent collapse controls have distinct 44-pixel mobile targets. A visible
mobile Close World Info button uses the host's close path because the corrected
full-height drawer covers the top-bar toggle.

The Node suite passes **175/175 tests**. Reorder tests cover drag, arrow, and
jump confirmation; cancellation; stale render, row, filter, sort, UID, and cache
ownership; overlap prevention; disposal; and originalData preservation. Other
new tests cover switch state/rollback and Moonlit observer lifetime.

The selected Playwright checks cover **129 distinct scenarios** on the final
production source: 60 mobile cases per engine at 320 × 568, 390 × 844, and
844 × 390, four deferred-rendering cases per engine at 390 × 844, and one
desktop keyboard-navigation case at 1440 × 1000. All have passing results.
Chromium's mobile matrix passed 60/60 on its first run. WebKit initially passed
58/60; the other two completed their extension assertions but failed the error
check because a fixture reload raced the host welcome screen's recent-chats
request. Both passed unchanged on an explicit rerun. The retained reports
therefore contain 131 attempts: 129 passed and two failed. No retry policy or
error whitelist was added to conceal the original failures.

Trace inspection places both recent-chats errors on the outgoing document,
41–52 ms after reload began and before the new navigation committed. The new
document's requests returned HTTP 200. The strict console audit retains these
two startup errors and six existing deferred-DOM sort warnings. Each warning
occurs when Book Sort is saved on a collapsed book: metadata and cached sort
are updated before the missing-row guard, and later expansion reads that sort
before constructing rows. This path is unchanged from the baseline. There
were no HTTP 503 responses, missing diagnostic attachments, or other unexpected
events in the selected runs.

Narrow portrait, landscape with enlarged text, editor labels, and sticky manager
tab screenshots were inspected. Optional Bulk Edit, External Editor, and STLO
integration callbacks were exercised with local substitutes. These checks use
browser emulation, not physical mobile devices or installed external plugins.

All 75 production files match the saved final source hashes and both isolated
runtime copies. The source, original failures, reruns, console audit, runtime
hash verification, and performance comparison are retained in the workspace's
`upstream-validation` directory. The live installation was not modified.

## October 15, 2026 — demand rendering and mobile interaction

Validation uses a separate SillyTavern 1.19.0 staging checkout and disposable
profiles on loopback ports 8001 and 8002. The running installation is unchanged.
Fixtures are synthetic, and the tests do not request generation or OpenRouter.

The Node regression suite passes **146/146 tests**, with no failures or skips.
Coverage includes cancellation and ownership of asynchronous navigation,
unmounted-entry reconciliation, selection and UID identity, deferred controls,
scroll-idle scheduling, pointer-target preservation, and repeated manager cleanup.

The final Playwright matrix passes **106/106 cases**, without retries or skips:
53 in Chromium and 53 in WebKit. It covers 320 × 568, 360 × 800, 390 × 844,
430 × 932, 844 × 390, 390 × 420, and 768 × 1024. The additional performance
regressions run at 390 × 844 in each engine. They cover unmounted rows, selection
pins, offscreen bulk edits, repeated cleanup, and first-action keyboard/pointer
behavior. With viewport hydration deliberately held, a middle-grip click leaves
ordering unchanged, while an immediate native drag saves the new order.

The combined console review has **zero unexpected events, zero HTTP 503
responses, and no missing diagnostic attachments**. Known upstream WebKit speech
synthesis errors, optional-plugin 404s, and deliberately injected save failures
remain recorded separately. All cases attach provider-metadata stub counts;
Horde boot metadata is fulfilled locally before navigation.

Representative narrow-screen, reduced-height, and landscape screenshots were
inspected. Picker actions remain reachable with long names, editor controls stay
readable, and numeric controls fit the mobile width. These are browser-emulation
results, not physical-device measurements or native-keyboard testing.

The final desktop compositor correction is a CSS-only addition above 1,000 px.
The mobile matrix and twelve mobile performance cases were completed before this
addition; the rule is inactive at every tested mobile width, and all other
production resources match byte for byte. The validation artifacts preserve both
source snapshots and check the exact CSS delta. All six desktop cases completed
on the final source with seven measured samples each and zero browser errors.
The full before/after comparison contains 36 completed core cases. Reconstruction
of the production patch matches all 70 runtime JavaScript/CSS files byte for
byte, and both cloned runtime copies match the final source. The desktop table
uses the theme tint's RGB channels with an
explicit opaque alpha, including when the surrounding theme is translucent.

The performance methodology and remaining costs are documented in
[PERFORMANCE.md](PERFORMANCE.md). Portable browser-test setup is in
[tests/mobile/README.md](tests/mobile/README.md).

## Version 2.3.5 — mobile bulk picker

Updated September 23, 2026. The bulk picker can scroll its whole form when a long
folder name or short viewport leaves insufficient room for the footer. Buttons,
search, and selectable rows have a minimum height of 44 pixels for touch input.
The regression scenario uses a 300-character folder name at 320 × 568 and
667 × 300, where the previous footer was clipped. All 94 regression tests passed,
and `git diff --check` found no whitespace errors. One earlier run intermittently
failed the existing request-admission timing assertion; that test file and the
subsequent full suite passed without changes.

The isolated SillyTavern 1.18.0 host passed Chromium touch-emulation checks at
320 × 568, 360 × 800, 390 × 844, 430 × 932, 844 × 390, 390 × 420, and 768 × 1024.
Long and unusual lorebook names and 300-character folder names remained readable;
touch filtering, selection, and clearing worked. Screenshots were visually
inspected, and no browser page errors were reported.

Actual emulated touch swipes scrolled the bulk form at 320 × 568, 844 × 390,
and 390 × 420. After scrolling, the footer was entirely inside the viewport,
the buttons received hits at their visible coordinates, and tapping Cancel
dismissed the dialog. Touch action buttons measured at least 44 pixels high.

These are browser-emulation results, not physical-device or Safari tests. The
390 × 420 case checks reduced available height; it does not reproduce a native
mobile keyboard or browser-toolbar behavior.

## Version 2.3.4

Validated on September 12, 2026. The bulk folder assignment update was checked with the existing Node test suite and an isolated SillyTavern 1.18.0 profile containing synthetic lorebooks.

## Automated regression tests

Run from this repository:

```powershell
node --experimental-vm-modules --test tests/*.test.mjs
```

**Result: 94 passed, 0 failed, 0 skipped.** The suite includes the previous 81 tests and 13 new bulk-assignment tests. The expected Node VM-module warning does not indicate a failure.

The new tests cover exact lorebook identities, search selection retention, selection controls, current-folder exclusion, sequential saves, duplicate-submit prevention, partial failures and explicit retry, dirty-editor protection, teardown while saving, and one final list refresh. They also exercise the real queued folder writer to verify that latest entries, unrelated metadata, and top-level fields survive assignment. Dialog cleanup and keyboard access to the folder menu are tested.

## Live SillyTavern checks

Three grouped browser checks passed in the isolated host:

- The checklist displayed exact Unicode, apostrophe-containing, and long lorebook names. Selections remained selected across searches; **Select visible** and **Clear selection** behaved as expected.
- A two-book batch saved the destination folder while preserving entries, custom metadata, and top-level fields. Reloading confirmed persistence, and books already in the destination were marked and disabled.
- Escape dismissed the dialog. Desktop and mobile screenshots were inspected after fixing toolbar button sizing: controls were readable, long names wrapped, and the dialog had no horizontal overflow.

The browser run reported **zero page errors**. Partial save failures, duplicate submissions, unsaved-editor guards, and interruption during saving were tested with controlled Node fixtures rather than induced in the live host.

The full suite is described in [tests/README.md](tests/README.md). Earlier performance checks are documented in [PERFORMANCE.md](PERFORMANCE.md).
