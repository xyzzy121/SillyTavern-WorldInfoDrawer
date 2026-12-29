# Mobile browser regression tests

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

These ten browser cases bring the complete suite to 406. They exercise
the shared checkbox, its fallback location, primary book changes while
choosing a destination, native assignment menus, direct entry navigation, folder counts
and the books actually saved by a folder bulk edit. They also disable and
reactivate the companion within a page and verify the default after reload.

The separate persistence check requires the Mobile QA fixtures. It creates
two lorebooks, three characters and chat data, changes the synthetic persona's
lorebook, checks server data and reopens all four assignment menus after a
reload. It restores the persona setting and leaves the created test data in
the disposable profile. Run it separately from all other tests on that profile.
