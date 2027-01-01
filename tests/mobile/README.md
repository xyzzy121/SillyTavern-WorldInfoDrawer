# Mobile browser regression tests

## Importing books on a phone

The user selects four SillyTavern lorebooks. The bar reaches halfway when
*Coastal Wildlife* uploads and a simulated server error interrupts *Coastal
Towns*. Two existing books need a decision. The user skips *Coastal Atlas*,
replaces *Coastal Trade Routes* and retries only *Coastal Towns*.

| Upload progress | First replacement |
| --- | --- |
| ![Half-filled bar above the book list with Cancel remaining](screenshots/import-progress.png) | ![Two books need a decision](screenshots/import-replace.png) |
| **Summary** | **Review** |
| ![Final counts and all three actions](screenshots/import-summary.png) | ![File results with a retry for Coastal Towns](screenshots/import-results.png) |

These screenshots use synthetic data in Chromium at 390 × 844 CSS pixels.
See the [import checks](#importing-multiple-books) to reproduce the workflow.

## Moving books on desktop and mobile

In this example, the user checks two books in Geography, adds *Coastal
trade routes*, then checks the collapsed Inland Sea folder. That selects
four books. *Ferry schedules* already belongs to Inland Sea, so the
confirmation offers to move three. The last screen shows a simulated
connection failure. Retrying saves only *Bellhaven Gazetteer*.

| Task | Desktop, 1440 × 1000 | Phone, 390 × 844 |
| --- | --- | --- |
| Start selection | [Folders tab](screenshots/books-desktop-start.png) | [Tools sheet](screenshots/books-mobile-start.png) |
| Check books and folders | [Mixed folder and checked books](screenshots/books-desktop-select.png) | [Range and selection bar](screenshots/books-mobile-select.png) |
| Choose a destination | [Folder dialog](screenshots/books-desktop-folder.png) | [Folder sheet](screenshots/books-mobile-folder.png) |
| Review current folders | [Four selected, three to move](screenshots/books-desktop-review.png) | [Expanded review](screenshots/books-mobile-review.png) |
| Retry one failure | [Remaining selection](screenshots/books-desktop-retry.png) | [Retry selected](screenshots/books-mobile-retry.png) |

The screenshots show Chromium with synthetic data. The
[folder move timings](book-move-timings.csv) cover selection, review,
restoring expanded books and saving on a separate loopback host.
See the [method and results](../../PERFORMANCE.md#selecting-and-reviewing-books).
The CSV uses `paired` for the main comparison and `saves` for timed
writes in the `series` column. The two repeat series, `warmReverse` and
`workflowReverse`, reverse which build goes first. The `visibility`
column distinguishes `paired` with no primary links from `mixed` with
one in four books hidden. Times are in milliseconds. Read, write and
refresh counts are totals for the measured rounds.

## The same book before and after

These screenshots show a synthetic lorebook in Chromium at 390 × 844 CSS
pixels with the same SillyTavern theme. The Before column uses `72470e4`.

| Task | Before | After |
| --- | --- | --- |
| Browse an expanded book | ![Icon tabs and small inline controls](screenshots/browse-before.png) | ![Search, Entries and Tools above touch controls](screenshots/browse-after.png) |
| Select two entries | ![Desktop instructions covering the selected entries](screenshots/selection-before.png) | ![Two highlighted entries and the selection bar](screenshots/selection-after.png) |
| Write an entry | ![Original editor with settings above the content](screenshots/editor-before.png) | ![Content above four settings sections](screenshots/editor-after.png) |
| Compare entries | ![Original Entry Manager toolbar and table](screenshots/manager-before.png) | ![Display, Bulk Edit and Find above the comparison table](screenshots/manager-after.png) |

The [Tools sheet](screenshots/tools-after.png) shows the five groups in one scrollable view.
The [Bulk Edit sheet](screenshots/bulk-after.png) keeps the count and Apply All Changes in view.

## Reading the timings

[Performance and responsiveness](../../PERFORMANCE.md) describes the paired
measurements in [mobile-timings.csv](mobile-timings.csv). These are separate
from Playwright's test durations. Each line summarizes one operation on one
build and library size, excluding the warmup. The fixture name gives books
× entries per book. For example, `500x8` contains 4,000 entries.

- `startup` includes the initial read. `open` opens the Drawer after startup.
  `warm` refreshes the list using the host cache.
- `drawerScroll` and `drawerTop` measure the Drawer. `scroll` and `toTop`
  measure Entry Manager. `focus` waits for its Order field to take focus.
- `jump` and `jumpZero` open the last and first entries. `hidden` and
  `hiddenZero` repeat those actions with the primary book hidden.
- A zero in `median_task_max_ms` means the median trial had no overlapping
  long task. A blank input delay means the operation ended before any input
  was sampled. `rounds_with_input` gives the sample coverage.

## Reproducing the checks

These Playwright tests exercise WorldInfo Drawer inside a separate SillyTavern
installation. Start that installation with a dedicated data directory on
`http://127.0.0.1:8001` or another loopback port above 8000, with this extension
installed. Set `ST_BASE_URL` explicitly. The test configuration rejects other
hosts and protocols.

The suite writes synthetic lorebooks named `Mobile QA — …` and
`Performance QA — deferred rows`, changes folder metadata and browser settings,
and uses a fresh browser context per test. Use a disposable profile with no
personal lorebooks, configured providers, or API credentials. The tests do not
request model generation. The host's startup Horde status, model-list, and
worker-list requests are fulfilled locally before navigation so those endpoints
do not proxy provider metadata requests. Per-test attachments count these stubs.

Run these PowerShell commands from this directory to install the pinned packages and browser binaries.

```powershell
npm ci
npx playwright install chromium webkit
$env:ST_BASE_URL = 'http://127.0.0.1:8001'
```

Run the main cases in both engines at 320 × 568, 360 × 800, 390 × 844,
430 × 932, 844 × 390, 390 × 420 and 768 × 1024. Run the additional performance
and virtualization cases at 390 × 844.

```powershell
npm test -- drawer.spec.mjs entry-manager.spec.mjs bulk-picker.spec.mjs phone-ux.spec.mjs
npm test -- performance-regressions.spec.mjs loading-improvements.spec.mjs manager-window.spec.mjs drawer-window.spec.mjs --project=chromium-390x844 --project=webkit-390x844
```

Together these commands run 318 cases. The phone workflows exercise tapping
and keyboard dismissal, safe focus return, scroll position, a shortened and
offset visual viewport, live resizing across 1,000 and 1,001 pixels, target
sizes and the grouped editor. They read back saved books to check Move,
Copy, Delete, New Entry and Apply All, including cancelled confirmations and
recovery after injected network failures. The large fixtures exercise Find,
focus after row eviction, mobile Back, Auto and Full mode changes, drag
reordering, overlapping UID changes, bulk edits across offscreen entries,
search, range selection and host updates. To check just deferred controls
and keyboard interaction, run

```powershell
npm test -- performance-regressions.spec.mjs --project=chromium-390x844 --project=webkit-390x844 --grep 'manager first interaction'
```

### Importing multiple books

Run [the import cases](book-imports.spec.mjs) against the isolated host.

```powershell
npm test -- book-imports.spec.mjs
```

To check the progress bar across all touch and desktop projects, run

```powershell
npm test -- book-imports.spec.mjs --grep 'partial progress|progress bar can cancel'
```

The rendering test pauses a five-file import after two files finish and
checks the pixels on either side of the 40% mark. Chromium repeats this
check with forced colors enabled. The test then enlarges the Drawer text
to 22 pixels, replaces one book and skips another. With all four result
counts visible, it checks that the buttons fit before a tap can scroll
them into view. It then retries the failed upload and dismisses the summary.

To run the six projects used for [import validation](../../VALIDATION.md), use

```powershell
npm test -- book-imports.spec.mjs --project=chromium-320x568 --project=chromium-390x844 --project=chromium-desktop --project=webkit-390x844 --project=webkit-844x390 --project=webkit-desktop
```

The tests open the real **Import Book** and **Import Into Folder** controls.
They pass files to the browser picker and check the stored JSON, request counts,
replacement prompts, progress, retries and folder placement. They include a
pending editor save, a bulk edit with Entry Manager open, a lost upload receipt,
a cancelled picker, two replacement prompts over an unsent chat draft and a
single Agnai conversion. One test holds four requests open together and checks
that cancelling the queue stops the next three.

Playwright supplies the selected files. To check Android's own picker, open
the test host on a phone, long-press one SillyTavern JSON file and select
two more. Use two existing books and one new name. Leave the first prompt
open until the new book finishes. Replace one book, skip the other, then
check **Review** and reload to verify the results. Repeat using the folder
menu. Multiple selection depends on the Android file provider.

### Moving multiple books

Run the 15 book move cases in both engines across all seven touch sizes
and the dedicated 1440 × 1000 desktop projects. The desktop projects
use mouse and keyboard input and cover book moves and imports.

```powershell
npm test -- book-moves.spec.mjs
```

These 240 cases include selection from the Folders tab, Tools and a book
menu, range selection across a collapsed folder, entry search, visibility,
rotation, enlarged text and the 1,000/1,001 breakpoint. One case runs
without the companion or any existing folders. The other checks cover
inline creation, duplicate names, refused storage, a removed destination, active
entry selection, drafts, queued saves and retry after a failed write.
The tests read the server payloads after moving and count writes. Install
Hide Primary Lorebooks for the two cases per project that change primary
ownership while reviewing or saving. Without it those cases are skipped.

### Menus and layout

The context-menu and upstream compatibility cases cover native three-dot and
collapse buttons, scrollable popup placement, enlarged text and rotation,
keyboard focus, backdrop/refresh/close cleanup, optional integration contracts,
enabled switches, Moonlit styling, attached editor labels, and sticky manager
controls. Local callbacks stand in for optional plugins. The tests fulfill the External Editor
request locally. Chromium also exercises an emulated touch swipe
inside a tall menu. WebKit checks the same scrollable geometry and reachability.

```powershell
npm test -- context-menu.spec.mjs context-menu-integrations.spec.mjs upstream-layout.spec.mjs --project=chromium-320x568 --project=chromium-390x844 --project=chromium-844x390 --project=webkit-320x568 --project=webkit-390x844 --project=webkit-844x390
```

This focused addition runs 78 cases. The mobile drawer's visible **Close World
Info** button uses the host close path. The top-bar toggle is covered while the
full-height drawer is open. Reorder cases explicitly accept the new confirmation
when replacing an order displayed with a different sort.

Results, screenshots, traces, and the HTML report default to the ignored
`test-results/` directory here. Set `ST_MOBILE_OUTPUT` to an absolute path for a
separate results directory. Do not run multiple suites against the same data
directory concurrently. Tests deliberately overwrite their shared synthetic
fixtures. Use separate host ports and data directories for concurrent runs.

The suite checks runtime errors as well as behavior. Browser-event attachments
retain expected injected save failures and the specific upstream WebKit speech
synthesis error separately from extension errors. Browser emulation checks
layout, touch input where supported and keyboard behavior. Real device
testing is still needed for software keyboards, system gestures and browser
chrome. Run performance measurements separately from other browser workloads.

## Optional Hide Primary Lorebooks integration

Install both extensions in the disposable profile. Use World Info Drawer 2.4.0
and Hide Primary Lorebooks 1.1.0 or later. Run these commands from `tests/mobile`
after the setup above. The first command covers Chromium and WebKit with both
mobile and desktop controls. A missing companion skips these integration tests.

```powershell
npm test -- primary-lorebooks.spec.mjs --project=chromium-390x844 --project=webkit-390x844
node ./verify-primary-assignments.mjs
```

These ten browser cases bring the complete suite to 646. They exercise
the shared checkbox, its fallback location, primary book changes while
choosing a destination, native assignment menus, direct entry navigation, folder counts
and the books actually saved by a folder bulk edit. They also disable and
reactivate the companion within a page and verify the default after reload.

The separate persistence check requires the Mobile QA fixtures. It creates
two lorebooks, three characters and chat data and changes the synthetic
persona's lorebook. It reveals the two primary books, moves them into a new
folder and checks their assignments on the server before and after the move.
It replaces both books while hidden, verifies the new entries and folders,
and reopens all four assignment menus after a reload. It restores the persona
setting and leaves the created test data in the disposable profile. Run it
separately from all other tests on that profile.
