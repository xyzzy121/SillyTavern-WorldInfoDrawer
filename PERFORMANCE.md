# Performance and responsiveness validation

## December 29, 2026 — moving lorebooks to a folder

The comparison used `ee84634` and the updated Drawer on a disposable
SillyTavern 1.20.1 loopback host with Hide Primary Lorebooks `e276599`.
Chromium 156 ran at 1440 × 1000 on desktop and at 390 × 844 with touch
emulation and 2× CPU slowdown. The browser test suite was stopped
during these measurements. Each trial started in a fresh context.
The host served synthetic books. The benchmarks supplied the same
settings and character data to each complete extension build.

Each library had 4,000 entries. The single book had no primary link.
In the other two libraries, one book in four was primary and hidden,
leaving 375 of 500 or 750 of 1,000 books eligible. The multi-book fixtures
used groups of ten. Each combination had one warmup and six measured
rounds per build, alternating the order of the two builds.

### Browsing before selection

Times are medians in milliseconds, `ee84634` → updated Drawer.
Startup runs from extension evaluation through the first refresh. It
includes reading and processing the books. Warm refresh reuses the
host cache. Search includes debounce and matches entry keywords.
Interactive timings include two animation frames after completion.

| Profile and books × entries | Startup | Warm refresh | Search | Expand | Scroll |
|---|---:|---:|---:|---:|---:|
| Desktop 1 × 4,000 | 129 → 131 | 67 → 61 | 167 → 183 | 80 → 81 | 167 → 166 |
| Mobile 1 × 4,000 | 257 → 258 | 98 → 96 | 182 → 175 | 80 → 80 | 167 → 167 |
| Desktop 500 × 8 | 1115 → 1076 | 173 → 201 | 173 → 183 | 264 → 266 | 292 → 299 |
| Mobile 500 × 8 | 1653 → 2185 | 360 → 365 | 183 → 183 | 312 → 319 | 450 → 467 |
| Desktop 1,000 × 4 | 1813 → 1817 | 304 → 301 | 190 → 191 | 566 → 597 | 473 → 511 |
| Mobile 1,000 × 4 | 2778 → 2817 | 640 → 640 | 233 → 216 | 755 → 751 | 800 → 788 |

Each build made 18,012 initial book reads across its 36 measured trials,
one per book per trial. The rest of the paired series made no further
book reads or writes. Both builds loaded 89 extension files before browsing.
The three new modules loaded on the first request to select books. All 144 sampled
scroll stops per build had a visible row, with at most 53 entry rows mounted.
Scroll measures four successive jumps through the expanded list and
waits for the last entry.

### Checking the mobile startup result

The 500-book mobile startup time increased from 1,653 to 2,185 ms in the
paired series. The read phase accounted for most of the difference
(1,345 → 1,843 ms). The median input p95 rose from 98 to 214 ms.
Two repeats reversed which build started the alternating sequence.

| Mobile series | Rounds per build | Startup | Warm refresh | Startup input p95 |
|---|---:|---:|---:|---:|
| 500 books, startup and refresh | 8 | 1667 → 1689 | 372 → 369 | 93 → 109 |
| 500 books, full workflow | 6 | 1730 → 1660 | 363 → 371 | 122 → 98 |
| 1,000 books, startup and refresh | 8 | 2890 → 2863 | 644 → 639 | 169 → 213 |

Neither repeat reproduced the 500-book slowdown. The results also vary
when timed from page navigation. With 1,000 books the medians from
navigation to first refresh were 5,012 → 5,685 ms in the main run and
5,665 → 5,108 ms in the repeat. These results do not establish a consistent
startup improvement or regression.

### Selecting and reviewing books

These medians are in milliseconds on the updated build. Start opens the
Folders tab or Tools and starts selection, including the first load of
the controls. Range selects 100 matching books across collapsed folders
using Shift-click or Range. Select all adds the remaining matches.
Review opens the list of selected books and their source folders.
The last two columns measure a separate stress case. All eligible
books start expanded. The Drawer releases entry rows when selection
begins and restores the visible entries on exit.

| Profile and eligible books | Start | Range | Select all | Open picker | Review | Start expanded | Restore |
|---|---:|---:|---:|---:|---:|---:|---:|
| Desktop 1 | 65 | — | 33 | 33 | 50 | 49 | 67 |
| Mobile 1 | 118 | — | 34 | 42 | 51 | 99 | 84 |
| Desktop 375 | 88 | 33 | 33 | 34 | 51 | 113 | 218 |
| Mobile 375 | 156 | 50 | 44 | 62 | 84 | 372 | 324 |
| Desktop 750 | 93 | 33 | 49 | 49 | 92 | 207 | 411 |
| Mobile 750 | 225 | 67 | 66 | 83 | 151 | 765 | 681 |

The largest library had 750 eligible books. Selecting the first book took
33 ms on desktop and 34 ms on the emulated phone. The single-book case
clears that check before timing Select all and has no range. Review renders
the selected names only when expanded. The restored list mounted at most
37 entry rows across the measured profiles.

Switching modes with every book expanded can still interrupt input. In the
largest mobile case the median input p95 was 69 ms when entering selection
with the folders collapsed and 284 ms when entering with all books expanded.
Restoring that expanded list had a median input p95 of 334 ms.

### Saving the selected books

Separate trials used the 1,000-book library with 750 eligible books and
all folders open. Each profile had one warmup and five measured rounds.
Each round started with freshly seeded data and moved three disjoint sets
of 10, 100 and 500 books into three new folders. Times start at confirmation
and include the final refresh and two frames. The write phase ends at the
last edit response. The test read every moved book back from the server
after timing, checking folder and entry count.

All times below are in milliseconds.

| Profile | Books moved | Total time | Write phase | Longest task | Input p95 |
|---|---:|---:|---:|---:|---:|
| Desktop | 10 | 931 | 404 | 133 | 112 |
| Mobile | 10 | 1884 | 743 | 374 | 232 |
| Desktop | 100 | 3194 | 2736 | 105 | 58 |
| Mobile | 100 | 6114 | 5256 | 281 | 71 |
| Desktop | 500 | 13874 | 13553 | 129 | 37 |
| Mobile | 500 | 25110 | 24114 | 162 | 76 |

All 6,100 measured writes were verified. Each batch issued exactly one
edit per moved book, no extra book reads and one list refresh. Saving is
sequential. In the 500-book mobile case the last edit returned after
24.1 seconds of the 25.1 second total. Progress stays visible during the
batch. The user's connection and the size of each book can substantially
change those times.

The [CSV file](tests/mobile/book-move-timings.csv) also gives ranges,
the number of runs with input samples, reads, writes and refresh counts.
Each task figure is the median of the longest browser task overlapping
that step in each run, with zero for a run with no reported long task.
A trusted F18 key was sent every 80 ms. Input p95 is the median of the
per-run 95th percentile delays between the event timestamp and dispatch.
A blank means no input was sampled. These are local measurements.
Network latency and device performance will affect timings elsewhere.

## December 28, 2026 — mobile Drawer and Entry Manager

The control was World Info Drawer `72470e4`, with virtualization enabled.
Both builds used Hide Primary Lorebooks `e276599` and the same synthetic data
on a disposable SillyTavern 1.20.1 loopback host. Chromium 156 ran at 1440 × 1000
and in touch emulation at 390 × 844 with 2× CPU slowdown. The benchmark ran
separately from the browser test suite. Each configuration had one warmup
and five measured rounds per build, alternating which build ran first. Each
trial started in a fresh browser context. A single book contained 4,000 entries.
The other libraries also had 4,000 entries, with one in four books marked
primary and hidden. This left 3,000 eligible entries.

Times below are medians in milliseconds, control → mobile update. Startup runs
from the extension entry point to completion of the first refresh. The read
phase includes fetching and processing the books. The warm refresh reuses
the host cache. Interactive measurements include two animation frames after
the action completes. Search includes the debounce delay, with **Entries**
enabled. The Tools, Bulk Edit and Display comparisons time opening the sheet
against switching to the corresponding tab. They expose different amounts of UI.

### Loading and search

| Profile and books × entries | Startup | Read phase | Warm refresh | Search | Clear |
|---|---:|---:|---:|---:|---:|
| Desktop 1 × 4,000 | 121 → 152 | 87 → 98 | 88 → 66 | 183 → 183 | 167 → 167 |
| Mobile 1 × 4,000 | 248 → 235 | 173 → 156 | 96 → 92 | 167 → 183 | 182 → 168 |
| Desktop 500 × 8 | 1050 → 1069 | 922 → 947 | 182 → 152 | 175 → 181 | 181 → 167 |
| Mobile 500 × 8 | 1706 → 1696 | 1403 → 1379 | 367 → 366 | 182 → 183 | 182 → 183 |
| Desktop 1,000 × 4 | 1746 → 2034 | 1524 → 1692 | 296 → 335 | 183 → 200 | 216 → 183 |
| Mobile 1,000 × 4 | 2836 → 2967 | 2305 → 2419 | 628 → 640 | 233 → 217 | 231 → 228 |

### Opening and scrolling

Expand opens every eligible book. Manager opening waits for editable controls.
Each scroll measurement includes jumps to 25%, 50%, 75% and the end. Manager
also waits for the order field at the destination. Return goes back to the top.

| Profile and books × entries | Expand | Drawer scroll | Drawer return | Manager open | Manager scroll | Manager return |
|---|---:|---:|---:|---:|---:|---:|
| Desktop 1 × 4,000 | 80 → 80 | 167 → 167 | 66 → 67 | 119 → 116 | 310 → 311 | 183 → 183 |
| Mobile 1 × 4,000 | 112 → 79 | 166 → 167 | 67 → 67 | 195 → 208 | 361 → 326 | 198 → 190 |
| Desktop 500 × 8 | 279 → 247 | 267 → 266 | 68 → 82 | 193 → 234 | 351 → 354 | 199 → 199 |
| Mobile 500 × 8 | 441 → 310 | 468 → 465 | 100 → 100 | 301 → 312 | 357 → 336 | 199 → 185 |
| Desktop 1,000 × 4 | 505 → 554 | 467 → 465 | 118 → 117 | 259 → 299 | 476 → 455 | 250 → 215 |
| Mobile 1,000 × 4 | 839 → 740 | 880 → 769 | 165 → 170 | 408 → 401 | 371 → 323 | 199 → 195 |

The updated build made 15,010 initial book reads across 30 measured trials,
one per book per trial. Subsequent operations added no book reads or writes.
All 240 sampled stops contained a visible row. At those stops the
Drawer mounted at most 53 rows and Manager at most 34, excluding spacers.

### Touch controls and direct links

| Profile and books × entries | Tools | Display | Bulk Edit | Focus order |
|---|---:|---:|---:|---:|
| Mobile 1 × 4,000 | 33 → 50 | 33 → 34 | 50 → 61 | 34 → 34 |
| Mobile 500 × 8 | 36 → 63 | 46 → 49 | 94 → 111 | 33 → 33 |
| Mobile 1,000 × 4 | 48 → 74 | 50 → 49 | 48 → 75 | 33 → 33 |

| 4,000-entry book | Last UID | UID 0 | Hidden last UID | Hidden UID 0 |
|---|---:|---:|---:|---:|
| Desktop 1 × 4,000 | 118 → 115 | 96 → 82 | 50 → 66 | 51 → 50 |
| Mobile 1 × 4,000 | 175 → 171 | 101 → 96 | 84 → 84 | 83 → 83 |

Hidden jumps created zero Drawer rows. Visible jumps checked that the target
row was mounted. Both paths verified the editor title.

[Measurements by operation](tests/mobile/mobile-timings.csv) include ranges,
input delays and the median duration of the longest overlapping browser task.
The input probe sent an unused F18 key every 80 ms. Each trial's 95th percentile measures time from
event timestamp to dispatch. Short operations may have few or no samples, so
the CSV records how many trials had a sample and leaves missing values blank.
Read, write and scroll sample counts are totals for the measured rounds.
These are local comparative measurements. Mobile emulation does not measure
physical touchscreen latency.

### Responsiveness and tradeoffs

The largest case has 750 visible books. Reading `innerWidth` after changing
their headers took 101–104 ms on the emulated phone. Checking the CSS media
query once per scroll area took 0–0.1 ms in a focused trace. The row height
estimate follows that breakpoint. Resizing invalidates measured heights.

For more than 400 expanded books using virtual rows, the Drawer registers
groups of windows with a limit of 400 books or a 200 ms work budget. A
collapse or filter change can supersede a paused pass. A direct jump still
registers the expanded lists before locating its target.

- Frequent yields after 60 ms or 200 books reduced the median input delay
  from 484 to 211 ms, but raised the median expansion time from 671 to
  1,083 ms. The browser had to lay out the changing library more often.
- In a separate three-round comparison, larger groups reduced input delay
  from 568 to 358 ms with expansion times of 750 and 745 ms. Both experiments
  used the mobile layout as their control.
- In the final 1,000-book comparison against `72470e4`, the median of the
  95th percentile input delays during expansion fell from 488 to 393 ms on
  mobile. On desktop it fell from 230 to 190 ms while expansion took 49 ms
  longer. Expanding this many books can still delay an interaction for
  several hundred milliseconds.

Only desktop startup with 1,000 books slowed by more than both 10% and 50 ms.
In the main run it took 1,746 → 2,034 ms, including
1,524 → 1,692 ms reading books. A separate startup and refresh check with
seven measured rounds per build gave 1,776 → 1,760 ms for startup,
1,562 → 1,522 ms for reads and 287 → 285 ms for warm refresh. Individual
startup times in the repeat ranged from 1,719 to 2,773 ms for the control
and 1,672 to 1,839 ms for the update. The slowdown did not repeat. These
samples are too variable to conclude that cold startup improved.

The largest sheet opening cost in the main run was an extra 27 ms. A
five-round 500-book repeat measured 36 → 62 ms for Tools. Building the
sheet took about 1 ms. Most of the remaining time was spent opening the
native modal and waiting for paint. The dialog keeps focus inside and
prevents interaction with the list underneath.

## December 27, 2026 — virtualized rows and cached entry navigation

The control is WorldInfo Drawer `c74a072`. Both versions used Hide Primary
Lorebooks `e276599`, the same synthetic fixtures and a disposable
SillyTavern 1.20.1 loopback host. Chromium 156 ran at 1440 × 1000 and
with an emulated 390 × 844 touch viewport at 2× CPU slowdown. Each profile
had a warmup and three matched rounds with alternating order in fresh browser
contexts. The single-book runs preceded the final adjustment to how multiple
lists share the scrollport. The workers could overlap. These medians describe one machine
and should be read as indicative, especially for short timings.

### Opening and scrolling

All times are milliseconds, control → Auto. Opening ends after the first
rows appear, including editable controls for Entry Manager. Four scroll
jumps go to 25%, 50%, 75% and the end. The measurements check the last UID
and wait for its order control in Entry Manager. Return checks UID 0.
Each operation includes two frames. The total is the median of each trial's
sum, so adding the individual medians may give a different result. Mounted
rows exclude spacers.

| Entries | Profile | View | Open | Four jumps | Return | Total | Rows at open |
|---:|---|---|---:|---:|---:|---:|---:|
| 500 | desktop | Drawer | 115 → 70 | 164 → 166 | 33 → 67 | 313 → 303 | 500 → 37 |
| 500 | desktop | Manager | 368 → 136 | 295 → 331 | 32 → 184 | 731 → 650 | 500 → 22 |
| 500 | mobile | Drawer | 451 → 114 | 166 → 184 | 33 → 65 | 647 → 363 | 500 → 32 |
| 500 | mobile | Manager | 595 → 243 | 344 → 417 | 32 → 214 | 966 → 859 | 500 → 19 |
| 4000 | desktop | Drawer | 1161 → 85 | 164 → 166 | 33 → 66 | 1358 → 317 | 4000 → 37 |
| 4000 | desktop | Manager | 2317 → 104 | 622 → 298 | 35 → 186 | 2974 → 603 | 4000 → 22 |
| 4000 | mobile | Drawer | 2291 → 124 | 151 → 172 | 33 → 66 | 2474 → 360 | 4000 → 32 |
| 4000 | mobile | Manager | 4640 → 347 | 807 → 413 | 23 → 199 | 5571 → 926 | 4000 → 19 |

At 4,000 entries, the median of the per-run 95th percentile input delays
during Manager opening fell from 866 to 18 ms on desktop and 2,384 to 67 ms
on mobile. During Drawer expansion those values fell from 846 to 3 ms and
1,247 to 41 ms. Input probes sent F18 every 80 ms. Short operations include
few samples, so the exact percentiles are less informative than the large
change in blocking time.

**Threshold choice.** Auto starts at 500 entries per Manager scope or across
the expanded, visible books together. In an earlier 200-entry Manager trial,
the faster opening did not offset the extra scrolling work. At 500, all four
measured totals improved, although the 10 ms desktop Drawer difference is
small enough to be noise. Opening a large list makes the biggest difference.

**Revisiting rows costs time.** In particular, Entry Manager waits for 120 ms
of idle time before creating controls automatically after scrolling. A click
or keyboard interaction can request an individual control immediately.
Full mode retains the rows and lets native browser Find see all displayed
entries. Each view has an independent preference and temporary override.

### Direct navigation with 4,000 cached entries

| Requested entry | Desktop ms | Mobile ms | Rows built on desktop | Rows built on mobile |
|---|---:|---:|---:|---:|
| Last UID, book collapsed | 989 → 87 | 846 → 175 | 4000 → 38 | 4000 → 33 |
| UID 0, editor already open | 762 → 82 | 213 → 98 | 0 → 37 | 0 → 1 |
| Last UID, primary book hidden | 336 → 50 | 610 → 84 | 4000 → 0 | 4000 → 0 |
| UID 0, primary book still hidden | 94 → 67 | 199 → 85 | 0 → 0 | 0 → 0 |

Both versions made zero additional book reads or writes during these jumps.
The construction counts include rows released before the measurement ends.
The 500-entry mobile jump to a visible last UID was slightly slower, 153 to
170 ms. Hidden entries open from cache without expanding the book or changing
the active filters.

### Many expanded books

With 4,000 entries distributed over 500 or 1,000 books, a quarter of the
books were assigned as primary. Showing those books and hiding them again
changed the Manager scope from 3,000 to 4,000 and back to 3,000. Each cold
load made one request per book. A cached reopen made none. Visibility and
scrolling generated no book writes.

A first implementation waited for intersection callbacks during scrollbar
jumps. Eight of sixteen measurements found no rows after two frames.
The revised Drawer locates the destination on large jumps and reads the
geometry of nearby lists together. All sixteen stops then showed rows, with
at most 53 mounted. These are single runs per configuration, in milliseconds.

| Library | Profile | Expand | Four jumps | Return | Total |
|---|---|---:|---:|---:|---:|
| 500 × 8 | Desktop | 1145 → 267 | 164 → 283 | 34 → 84 | 1343 → 634 |
| 500 × 8 | Mobile | 2102 → 485 | 870 → 475 | 159 → 100 | 3131 → 1060 |
| 1000 × 4 | Desktop | 1281 → 617 | 358 → 598 | 32 → 100 | 1671 → 1314 |
| 1000 × 4 | Mobile | 2554 → 850 | 152 → 785 | 34 → 158 | 2740 → 1794 |

The complete sequence improved in all four runs. Scrolling alone took
longer in three of them. Full rendering remains an option for frequent
jumps between previously rendered books.

### Bulk work and library loading

Earlier stage measurements checked a 4,000-entry probability edit, including
entries that never appeared onscreen. Each variant wrote one book and an
independent read verified all 4,000 values. The three-run medians for that
stage were 1,437 → 286 ms on desktop and 4,225 → 399 ms on mobile. These
figures preceded the final navigation and focus fixes.

Virtualization changes the rows rendered after data is available. Startup
still reads every book and builds its header. The timings above should not
be used to estimate a cold-start speedup for libraries with many books.
See [validation](VALIDATION.md) for regression coverage.

## December 24, 2026 — primary lorebook compatibility

The control was Drawer `1b03834`, which already includes the six loading
improvements described below. The candidate was Drawer `3a616ea`.
Standalone runs loaded only the Drawer. Paired runs added Hide Primary
Lorebooks `e9dcf2c` to the control and `e276599` to the candidate. Both
versions displayed the same books in these comparisons. The mixed workload
below measures the new behavior separately.

SillyTavern 1.20.1 served synthetic books over loopback. Playwright 1.64.0
started a fresh Chromium 156.0.8078.4 context for each run at 1440 × 1000
or mobile 390 × 844 with 2× CPU slowdown. Both trees used the same request
routing and timing probes. The order alternated within each comparison.
The main run had 38 discarded warmups and 114 measured trials. Each cell
below shows medians in milliseconds across three trials per version. The
[complete timing table](tests/mobile/primary-lorebook-timings.csv) also gives
the ranges, sample counts, input delays and long tasks for each stage.

### Loading the same 4,000 entries

Startup runs from Drawer module evaluation through the last list pass.
Opening measures the first click after the host has settled through a
visible Drawer and two animation frames. Cached refresh rebuilds the list.

| Books × entries | Configuration | Desktop startup | Mobile startup | Desktop cached | Mobile cached |
| --- | --- | ---: | ---: | ---: | ---: |
| 100 × 40 | Drawer alone | 447 → 398 | 640 → 639 | 59 → 70 | 163 → 158 |
| 100 × 40 | Paired | 395 → 395 | 641 → 675 | 88 → 86 | 162 → 178 |
| 500 × 8 | Drawer alone | 1,175 → 1,083 | 1,660 → 1,583 | 180 → 171 | 520 → 436 |
| 500 × 8 | Paired | 1,093 → 1,058 | 1,753 → 1,787 | 158 → 183 | 532 → 468 |
| 1,000 × 4 | Drawer alone | 1,828 → 1,830 | 2,867 → 2,904 | 268 → 274 | 765 → 751 |
| 1,000 × 4 | Paired | 1,802 → 1,839 | 3,126 → 3,188 | 281 → 268 | 735 → 745 |

Every startup completed one list pass with one read per book. The check
for which books needed entry rows ran three times at startup and twice
per cached refresh at all four library sizes, including the single book. The full
library stays available for direct links and assignments. Cached refresh,
source changes, search and visibility changes made no book reads or writes.
For the paired 100-book case, first open took 32 → 30 ms on desktop and
39 → 37 ms on mobile. Matching an entry took 167 → 167 ms and 184 → 183 ms
respectively, including the debounce.

### Hiding one book in four

The updated pair started with 75, 375 or 750 visible books. Each toggle or
primary reassignment produced one notification. The 100-book case waited
for both the list and the open Entry Manager, verifying the book and UID
of each row. It rebuilt the table once per change. The larger library
cases measured the Drawer with Entry Manager closed.

| Action | Desktop median (range) | Mobile median (range) |
| --- | ---: | ---: |
| Reveal 1,000 entries, table grows to 4,000 | 1,106 (1,076–1,374) | 3,272 (2,792–3,440) |
| Hide 1,000 entries, table returns to 3,000 | 1,026 (915–1,140) | 2,244 (2,063–2,448) |
| Reassign one primary, table stays at 3,000 | 945 (823–1,046) | 2,478 (2,471–3,981) |
| Reveal 125 of 500 books, list only | 49 (49–49) | 230 (182–232) |
| Reveal 250 of 1,000 books, list only | 80 (60–99) | 465 (452–481) |

Input delay was measured with trusted F18 key events sent every 80 ms,
from the event timestamp until its handler ran. The 95th percentile pools
events across measured trials. Blank cells indicate no events sampled.
With the 100-book mixed library, the mobile 95th percentile was 3 ms during
entry search and 1,527 ms during reveal with Entry Manager open. Replacing
thousands of table rows is still expensive. These builds do not virtualize rows.

### One 4,000-entry book

| Action | Desktop alone | Desktop paired | Mobile alone | Mobile paired |
| --- | ---: | ---: | ---: | ---: |
| Expand | 906 → 920 | 990 → 861 | 2,236 → 2,233 | 2,267 → 2,227 |
| Jump to the final mounted row | 891 → 718 | 731 → 687 | 1,022 → 1,109 | 1,078 → 1,205 |
| Reopen clean editor | 510 → 512 | 772 → 472 | 183 → 201 | 196 → 197 |
| Open Entry Manager | 1,823 → 1,716 | 1,795 → 1,628 | 3,729 → 3,852 | 3,813 → 3,814 |
| Focus first order field | 143 → 135 | 150 → 132 | 388 → 376 | 390 → 377 |
| Scroll to last editable row | 415 → 379 | 420 → 372 | 592 → 577 | 657 → 1,022 |
| Reveal Sticky | 1,564 → 2,000 | 1,601 → 1,632 | 4,257 → 4,301 | 4,348 → 4,701 |
| Apply and save probability | 1,404 → 1,204 | 1,306 → 1,457 | 3,279 → 3,150 | 2,638 → 3,874 |

Each run began with a reset book. All 32 runs reused the clean editor,
created 4,000 manager rows with ten initial cells each and populated 4,000
Sticky cells on first reveal. Every bulk action submitted one save. An
independent read after the timer stopped verified all 4,000 probabilities.

### Follow-up measurements

The larger differences and inconsistent results were checked with fresh
warmups and five measured trials per version. The CSV keeps the initial
and repeat batches separate. One desktop repeat stopped after its first
warmup because Windows refused the host's file rename while resetting the
synthetic book. That batch was discarded and restarted from the first
warmup. The failure happened during fixture setup, outside the timed saves.

On 100 books the standalone desktop repeat reversed the initial startup
and refresh differences, measuring 350 → 368 ms and 83 → 74 ms. Paired
mobile startup again had a higher median, 599 → 661 ms, with overlapping
ranges of 588–975 and 575–758 ms. The median time spent loading books
went from 475 to 517 ms. Header construction took 106 → 116 ms. Both
versions made exactly 100 reads. Median cached refresh was 155 ms for
both and first open was 39 → 35 ms.

The desktop repeat showed why the initial 772 → 472 ms paired editor
reopen should be treated cautiously. It measured 476 → 508 ms the second
time. Bulk completion was 1,143 → 1,155 ms standalone and 1,130 → 1,134 ms
paired. The corresponding 95th-percentile input delays were 255 → 358 ms
and 284 → 354 ms. First Sticky reveal took 1,372 → 1,559 ms standalone
and 1,460 → 1,630 ms paired. The first reveal still creates a cell for
every row. The reveal code was unchanged between these two builds.

On paired mobile the repeat reduced the apparent scroll difference to
637 → 655 ms and bulk completion to 3,306 → 3,340 ms. First Sticky reveal
was still slower at 3,958 → 4,735 ms, with overlapping ranges. The
95th-percentile input delay during bulk apply rose in both comparisons,
from 746 to 925 ms initially and 692 to 888 ms on repeat.

The new bulk path validates one book, updates its entries and submits
the complete payload before yielding to refresh controls. This avoids
leaving partial edits in memory if a later book becomes ineligible.
In a separate mobile test of the updated pair, a trial version yielded
after collecting targets and before committing changes. This reduced
95th-percentile input delay from 804 to 480 ms. It also moved median
request submission from 109 to 777 ms and completion from 3,321 to
3,605 ms. This diagnostic used only manager opening and bulk apply,
one warmup and three measured trials per variant. In the diagnostic CSV
rows, the control is the shipped pair and the candidate adds the yield.
The additional yield was left out of the shipped version.

## Loading changes after ed3dc98

The initial grouping setting now matches the first list request. During a full
refresh, header creation records each book's state and the winning refresh
checks which rows are needed after grouping and search settle. Individual
clicks still update immediately. Expansion swaps in one populated list. Direct
navigation sizes the editor before attaching that list, after the last batch
of rows. Reopening a clean editor checks its mounted row, layout, revision and
save payload. A dirty editor keeps its draft.

Entry Manager keeps all rows and creates initially hidden cells on first use.
For 4,000 entries with the default columns, this reduces the initial body from
72,000 cells to 40,000. Revealing a column creates its missing cells in batches.
The scroll observer starts with the stylesheet's default container. A resize
observer verifies it after layout, including custom themes and rotation.

The comparison alternated the original and modified code on an isolated
SillyTavern 1.20.1 host. Each profile had one warmup per version and three
measured trials per version. Values are medians in milliseconds. Chromium
156.0.8078.4 ran headless at 1440 × 1000 and in mobile emulation at 390 × 844
with a 2× CPU slowdown. Testing used synthetic entries.

| Action | Desktop before | Desktop after | Mobile before | Mobile after |
| --- | ---: | ---: | ---: | ---: |
| Startup, 100 books of 40 entries | 405 | 409 | 739 | 568 |
| Cached refresh, same books | 73 | 74 | 224 | 243 |
| Expand a 4,000-entry book | 2,535 | 921 | 6,572 | 2,958 |
| Jump to the last mounted entry | 538 | 466 | 425 | 395 |
| Reopen a clean editor | 922 | 673 | 428 | 208 |
| Open Entry Manager | 2,091 | 1,719 | 4,767 | 4,110 |
| Focus the first order field | 146 | 126 | 372 | 361 |
| Scroll to the last editable row | 553 | 477 | 742 | 725 |
| Apply and save a bulk probability | 867 | 789 | 2,460 | 2,453 |

Each startup completed one pass. A cached refresh of 100 books issued two
collection checks, down from 103, and made no HTTP reads. Small timing
differences varied across runs. Expansion and clean reopen had separate timing
ranges between versions on both profiles. All measured bulk saves were
verified by reading back the 4,000 entries from the server.

A five-trial repeat of the 100-book mobile workload reversed the startup and
cached refresh differences. Startup went from 590 to 647 ms and cached refresh
from 203 to 171 ms. First opening the drawer went from 56 to 95 ms in the
primary comparison and from 62 to 56 ms on repeat. These short timings are
sensitive to host load.

The first reveal of a hidden column costs more. Showing Sticky on all 4,000
rows took a median 2,526 ms before and 4,012 ms after across three mobile
observations per version. A single desktop check took 1,115 and 1,141 ms.
The table retains a column's cells after the first reveal. Column visibility
is saved, so a column left visible is built when the next table opens.

## October 15, 2026: selective upstream adoption

This comparison uses the clean fork at `60f62f5` as its baseline and the final
upstream-adoption/mobile-menu source as its after snapshot. It is separate from
the demand-rendering comparison below. Both use the same isolated SillyTavern
1.19.0 host, Node 26.2.0, Playwright 1.64.0, and Chromium 156.0.8078.4.
No other browser test workloads ran during these measurements.

The fixture is one book containing 4,000 short entries. Mobile uses 390 × 844
with 4× CPU throttling; desktop uses 1440 × 1000 at native speed. Each batch
discards one warmup. Synthetic book reads include serialization and parsing,
but exclude disk/network latency. Saves and provider metadata are intercepted
locally; no model generation is requested.

| Manager opening batch | Measured samples per version | Before median | After median | Change |
| --- | ---: | ---: | ---: | ---: |
| Mobile, initial comparison | 3 | 7,987 ms | 9,204 ms | +15.2% |
| Mobile, focused repeat | 5 | 8,684 ms | 7,322 ms | −15.7% |
| Desktop, initial comparison | 3 | 1,897 ms | 1,418 ms | −25.2% |

The initial mobile slowdown did not reproduce in the focused repeat. The
five-sample ranges were 7,108–9,065 ms before and 6,751–9,135 ms after. These
small, variable batches do not establish a speedup or a repeatable opening
regression. Keep both batches when interpreting the result; do not select only
the favorable run. A 4,000-row manager still has a substantial opening cost on
the throttled mobile profile.

All cases retained 4,000 logical rows with roughly 197 mobile or 213 desktop
controls when the manager opened, rather than controls for every row. Closing
released all manager and entry rows. The benchmark recorded no browser errors.
Static review found no added per-row query or focus polling in manager opening;
reorder snapshots run only when a reorder is requested, and context-menu
observers/listeners exist only while their popup is open.

Scrolling and settlement are supplemental single observations per batch, not
repeated distributions. The after samples hydrated 232 more intermediate
controls than the before samples, so first-scroll times compare different
amounts of work. The existing 120 ms scroll-idle scheduler can resume between
the benchmark's two-frame scroll steps when frames are long. The report keeps
these control counts beside the timings. Warm-scroll observations were lower
on mobile and similar on desktop, but likewise do not establish a repeatable
speed change. The new sticky mobile tab dock includes theme blur; no specific
regression from that rendering cost was established by these measurements.

Workspace artifacts are in `upstream-validation`: `report.html` and
`comparison.json` preserve the initial pair; `confirmation-report.html` and
`confirmation.json` preserve the focused mobile repeat. Each links its raw
results, actual sample counts, ranges, lifecycle counters, and request counts.
Source hashes cover the exact files served by each benchmark; both after
snapshots and the functional-test runtime copies match the final production
source. See [VALIDATION.md](VALIDATION.md) for the functional results and retained
host-startup diagnostics.

## October 2026: demand rendering and mobile responsiveness

Collapsed books now retain their headers and cached data without constructing
entry rows. Expanding a book creates its rows with cancellation checks and a work
budget. Collapsing or hiding it releases rows unless an editor, selection, drag,
or navigation request still needs them. Search operates on cached data, and
entry updates invalidate only the affected search and sort work.

The Entry Manager retains every logical table row. It creates editing controls
only for enabled columns near the viewport, or immediately when a cell receives
click or keyboard interaction. Automatic control creation pauses during scrolling
and resumes after 120 ms of idle time. This avoids repeatedly laying out the
entire table while the viewport moves. Control creation after scrolling is still
work and is included separately in the measurements. A lightweight native drag
handle remains available before the row's editing controls are created.

Bulk edits skip unchanged preview text and attributes, yield after real batches,
and use maintained selection counts. UID renumbering updates canonical identities
for both mounted and deferred views. Closing a view releases its observer,
pending work, scroll listener, dropdown listeners, and table references.
Navigation ownership spans row loading and editor construction so an older
request cannot replace a newer selection or reopen a cleared editor.

On desktop, the table uses an opaque background with the theme tint's RGB
channels. This gives Chromium a continuous painted surface for accelerated
scrolling. A transparent table of deferred cells produced tens of thousands of
fragmented touch/wheel regions under the host's document-level input handlers.
In a 1,000-row diagnostic, the background reduced Layerize processing from about
2.85 seconds to 8 milliseconds. The table is intentionally opaque even when the
surrounding theme is translucent; this rule applies only above 1,000 px.

The current comparison uses an isolated SillyTavern 1.19.0 staging checkout,
Node 26.2.0, and Playwright 1.64.0. Its baseline is this repository's `cd761ee`
checkout plus the completed mobile fixes, before the demand-rendering changes.
The older measurements below use a different baseline and must not be pooled
with this comparison.

The six synthetic fixtures are 1,000 entries across ten books; 20,544 entries
across 96 books with short or large content; and single-book managers with
1,000 entries, 4,000 short entries, or 4,000 large entries. The largest library
is approximately 150 MB of JSON. Browser profiles are mobile Chromium at
390 × 844 with 4× CPU throttling, mobile WebKit at 390 × 844 at native speed,
and desktop Chromium at 1440 × 1000 at native speed.

The final comparison retains the twelve completed mobile fixture/profile cases
and repeats all six desktop cases after the desktop-only background correction.
The mobile measurements and 106-case functional matrix precede that last CSS
addition. Every other production resource is byte-identical, and the added
media query is inactive at all measured mobile widths. Separate source hashes
and an exact CSS-delta check preserve that provenance; samples from different
source revisions are not pooled within a profile.

Core timings use one discarded warmup and seven repetitions. They include
two animation frames after the operation. Cold loading includes in-memory JSON
serialization and parsing, excluding disk/network latency. Search excludes its
typing debounce. Supplemental interactions use a single measured sample and
include first expansion, scrolling, filtering, sorting, and individual/bulk saves.
The updated scrolling diagnostic also waits for the final viewport's deferred
controls, so work moved until after scrolling is not omitted.

Final measured examples below use mobile Chromium at 390 × 844 with 4× CPU
throttling. Core timings and element counts are medians of seven repetitions.

| Workload | Before | Updated |
| --- | ---: | ---: |
| Reopen a collapsed 20,544-entry library | 13,901.6 ms | 1,060.5 ms |
| Search the collapsed 20,544-entry library | 16,643.6 ms | 26.1 ms |
| Elements in the collapsed 20,544-entry drawer | 268,174 | 1,102 |
| Open the 4,000-entry short-content manager | 30,670.1 ms | 8,264.8 ms |
| Initial controls in the 4,000-entry manager | 80,061 | 197 |
| Elements in the 4,000-entry manager | 360,428 | 108,887 |

Final desktop Chromium manager-opening medians, also with seven repetitions:

| Manager fixture | Before | Updated |
| --- | ---: | ---: |
| 1,000 short entries | 1,440.8 ms | 484.7 ms |
| 4,000 short entries | 7,599.6 ms | 1,650.4 ms |
| 4,000 large entries | 7,757.1 ms | 1,543.9 ms |

All eighteen updated fixture/profile cases completed, including their planned
supplemental interactions. No browser errors were recorded in the final desktop
run. The complete before/after comparison contains 36 core cases with seven
measured samples each.

Supplemental interactions have only one sample each. In the same 4,000-entry
manager, sorting took 719.1 ms versus 35,811.8 ms, and a bulk strategy edit took
5,654.9 ms versus 9,017.0 ms. These figures are diagnostics, not seven-run medians.

The deferred work has observable costs. Expanding the entire 4,000-entry book
took 11,805.8 ms versus 3,502.5 ms; the corresponding cold library load fell from
1,635.8 ms to 203.7 ms. This fixture therefore costs more to load and fully expand,
even though collapsed loading and manager opening improve. The twelve-jump scroll
sample took 2,341.1 ms versus 1,570.8 ms, followed by another 1,295.1 ms to settle
and create controls in the final viewport. A warm repeat took about 764 ms.
The baseline already created all controls before scrolling and has no separate
warm-repeat measurement. Faster initial rendering does not eliminate this work.
The desktop 4,000-entry short book also shows this first-expansion tradeoff:
2,323.4 ms versus 630.1 ms in its single supplemental sample.

The 4,000-entry short manager's Chromium lifecycle check opens and closes eight
times, including warmup. After garbage collection, browser-wide DOM nodes were
34,837 before and 34,842 after, with zero connected manager rows after closing.
These counters include the host and cached fixture data; they demonstrate release
of the large detached table, rather than an extension-only memory measurement.

The baseline's two 4,000-entry WebKit bulk operations exceeded their 180-second
watchdogs. Those failures were retained; their seven core opening/rebuild samples
were collected separately. Missing supplemental values are not zero-duration
results. Both updated bulk operations completed: about 4.56 seconds for short
content and 5.09 seconds for large content, with one sample each. Browser emulation
does not establish physical-device performance, and
repetitive synthetic content can have different memory behavior from real books.

Large managers still pay layout and paint costs for their complete logical table.
Expanding a large book incurs row construction that was deferred from opening the
drawer. The approximately 8 ms JavaScript work budget is not an upper bound on
host code, browser layout, or total interaction time.

Run the unit suite with the command below. The independently installed mobile
suite and its 106-case matrix are described in [tests/mobile/README.md](tests/mobile/README.md).

## Earlier performance baseline (version 2.3.3)

The comparison baseline is commit `72af626df2cdbc3dd801740bb756fd4d4abcd28a`
(extension version 2.3.3). Before editing, all 66 files in the prepared baseline
snapshot matched the checkout by SHA-256.

## Implementation

- Four concurrent book reads share an in-flight lookup; completed data is not
  retained in an additional persistent loading cache. Rendering preserves book,
  folder, and entry order.
- Refreshes, searches, and table/script renders have generation and ownership
  checks. Obsolete work cannot publish into a replacement view.
- Rendering uses an approximately 8 ms work budget, capped at 50 rows; search
  checks at most 200 entries per slice. `scheduler.yield()` is used when present,
  with a real timer-task fallback for other browsers.
- Search bookkeeping is constant-time per admission and retains at most 10,000
  cached entries. Larger libraries remain searchable without clearing the useful
  cache on every overflow. Name-only searches restore only previously hidden rows.
  Entry search determines each book's matches before updating its rows, hiding
  confirmed nonmatching books before row writes. Books that match are never
  temporarily hidden during their scan, preserving their visible position.
- Initial Entry Manager filters are prepared once and applied during row builds.
  Order-independent filter passes use unsorted source traversal. Script execution
  retains its original ordering, with a 250 ms replacement debounce.
- World Info events coalesce for 100 ms by book and reconcile serially. Direct
  recovery joins the same queue and awaits its result. Entry-only reconciliation
  remains atomic with respect to input because inline edits share its cache.
- Range selection uses a local membership set; bulk collapse controls update
  their aggregate state once. Save acknowledgement checks the mounted editor
  model and live dirty controls before clearing dirty state.

The implementation retains all entry rows and existing integration selectors.
Memory and layout work still grow with the number of entries and visible table
controls. Host cloning, sorting, and final browser layout can exceed the work
budget; it is a cooperative-loop target, not a guaranteed maximum task duration.

## Reproduce the automated regression tests

```powershell
node --experimental-vm-modules --test tests/*.test.mjs
```

Tests use the built-in Node runner and small VM adapters for host-dependent code;
they add no runtime dependencies. See `tests/README.md` for coverage.

## Browser measurement setup

Measurements use the supplied SillyTavern 1.18.0 checkout, Node 26.2.0, bundled
Playwright 1.62.1, and Edge 152.0.4191.66 in headless mode at 1440 × 1000.
Baseline and candidate run serially, using fresh browser contexts with the same
synthetic data and settings. No personal lorebooks are included.

The task-specific harness and raw results are in `E:\DELETE\temp\stwid-perf`.
`benchmark.mjs` intercepts only the extension source, settings, and World Info
fixture routes. It adds observation markers without changing production files.
The baseline source remains in that directory's `baseline` subdirectory.

Start the isolated test host from `E:\DELETE\SillyTavern`:

```powershell
node server.js --configPath E:\DELETE\temp\stwid-perf\host-config.yaml --dataRoot E:\DELETE\temp\stwid-perf\host-data --port 8017 --listen false --browserLaunchEnabled false
```

Run `benchmark.mjs` with `STWID_VARIANTS` set to `baseline` or `candidate` and
`STWID_OUTPUT` set to a distinct JSON filename. The default workload set is:

| Workload | Books | Entries |
| --- | ---: | ---: |
| control-10x20 | 10 | 200 |
| medium-20x500 | 20 | 10,000 |
| distributed-100x500 | 100 | 50,000 |
| single-1x50000 | 1 | 50,000 |
| many-1000x50 | 1,000 | 50,000 |

The medium workload takes the first 20 sorted books from the distributed fixture.
Completed comparisons use one warmup plus five measured cold loads and warm
searches. The control and medium workloads also repeat table construction five
times after warmup. The 50,000-entry table is a single bounded stress attempt.
Loading has a 180-second limit; complete table/filter and search sequences have
120-second wall-time limits for the control and medium workloads. Each
50,000-entry table/filter stress attempt has a 30-second wall-time limit; its
cold-load and search limits remain 180 and 120 seconds. The harness persists
completed samples before teardown. Cleanup obtains the exact owned process IDs through CDP
`SystemInfo.getProcessInfo`, terminates child processes before the parent, and
checks that no owned orphan renderers remain after a timeout.
Timeouts are reported as limits, not successful timing samples.

The [local artifact manifest](E:/DELETE/temp/stwid-perf/README.md) describes the
harnesses and retained diagnostics. Only baseline search records from
`search-index-results.json` are used below; final candidate search records are
from `search-index-final-candidate-results.json`. Earlier candidate query
series predate the final search refinement and are diagnostic only.
`candidate-stress-results.json` supplies only distributed cold-loading and
table-timeout evidence: its later single-book and many-book cases were
contaminated by orphan renderers from the earlier cleanup implementation and
are excluded. `remaining-stress-results.json` replaces those cases after the
cleanup correction.

Recorded metrics include extension initialization time, query-to-result time,
table construction time, long-task counts/durations, event-loop delay, row/node
counts, and World Info read counts. The original harness measures correct DOM
state, not guaranteed completion of the subsequent browser paint. Query timing
includes the retained 125 ms debounce. Event-loop delay is a timer-lag proxy, not
a direct physical-input latency measurement. Long Task observer delivery can lag
the DOM completion marker, so these original samples must not be interpreted as
upper bounds on later layout/paint work.

The `columnFilter` series measures reapplying the current strategy filter to
isolate traversal/computation from a changed table's layout. Actual filter
selection and expected visibility are checked by `integration.mjs` and the
regression tests. An additional 10,000-row filter-change attempt is retained in
`candidate-results.json`; it reached the 120-second complete-interaction limit
after table construction and the first changed-filter sample.

`search-index-benchmark.mjs` uses fresh contexts to measure the first entry query
including index population, followed by a populated-index query. It also records
a presentation opportunity after two animation frames. This marker is called
`paintedElapsedMs` in the raw data; it is not a measurement of compositor pixels.
A trusted Shift keydown/up is requested 130 ms after the first input signal.
Event Timing input delays are reported only for observed events; missing
modifier-key events are censored/unreported, not measured zero latency. The
16 ms Event Timing reporting threshold applies to event duration and does not
establish a precise upper bound on the input delay of omitted modifier events.

## Completed control and 10,000-entry comparisons

Every value below is a median excluding records marked `warmup: true`. The
percentage is `(candidate / baseline - 1) × 100`; negative elapsed-time changes
mean faster completion. Cold loading and table construction each
have five measured samples per variant and workload. Filter reapplication has
25 measured samples per variant and workload: five applications on each of five
measured table builds, excluding the first application on each build.

The 200-entry loading/table/filter comparison comes from
`control-final-results.json`, which contains both variants in the same completed
run. The 10,000-entry cold comparison uses `baseline-results.json` and
`candidate-results.json`; the completed candidate table/filter series is in
`candidate-medium-table-results.json`. Results from these separate series are
not pooled. In particular, the medium candidate table warmup and changed-filter
sample in `candidate-results.json` are not included in the completed table or
filter medians. Loading, table, and filter code did not change in the final
search refinement, so these completed measurements remain applicable. Final
entry-query comparisons are reported in the next section. No final control or
medium name-only-query rerun is claimed from the earlier query series.

| Workload | Metric | Baseline median | Candidate median | Change |
| --- | --- | ---: | ---: | ---: |
| 200 entries | Cold initialization to ready DOM | 828.4 ms | 147.1 ms | −82.2% |
| 200 entries | Entry Manager table construction | 396.6 ms | 332.9 ms | −16.1% |
| 200 entries | Strategy filter reapplication | 0.8 ms | 0.2 ms | −75.0% |
| 10,000 entries | Cold initialization to ready DOM | 7,846.4 ms | 1,262.4 ms | −83.9% |
| 10,000 entries | Entry Manager table construction | 43,571.9 ms | 46,739.1 ms | +7.3% |
| 10,000 entries | Strategy filter reapplication | 32.6 ms | 8.7 ms | −73.3% |

Cold time starts at the extension initialization marker and ends when the
expected books are present and loading has cleared. Table time starts
at the real Entry Manager toggle and ends after the expected table rows are
observed. Filter time measures the synchronous call to reapply the current
strategy predicate, before querying the visible row count; it does not include
the layout cost of changing the selected strategy.

Both variants retained exactly 200 rows and 2,831 drawer nodes in the control
and 10,000 rows and 130,331 drawer nodes in the medium fixture. Cold reads were
exactly 10 and 20 books respectively. Filter reapplications retained 200 and
10,000 visible entry rows. These counts support equivalent results for the
measured operations, rather than reduced data or DOM coverage.

The gains are strongest in loading and redundant filter work. They do not make
every interaction faster: the final entry queries below regressed, and the
10,000-row table still took 46.7 seconds versus 43.6 seconds for baseline. The
candidate's 25 measured medium filter reapplications ranged from 6.1 to
1,875.7 ms, versus 29.4 to
50.1 ms for baseline. The improved 8.7 ms median does not rule out a slow outlier.

The original timing series also shows remaining responsiveness limits. The
median of each run's maximum timer delay during medium table construction fell
from 34,724.9 to 4,334.1 ms, while its median reported longest task rose from
2,552 to 2,844 ms. During medium cold loading, maximum timer delay increased
from 344.2 to 670.7 ms despite the much shorter total load. These are diagnostic
timer and observer measurements, not physical keyboard latency. In particular,
the original Long Task observer may not have delivered the final layout task
when the DOM marker is sampled; zero reported tasks does not prove that an
interaction avoided blocking or finished painting.

## First search, presentation, and keyboard responsiveness

The baseline records in `search-index-results.json` and final candidate records
in `search-index-final-candidate-results.json` each contain one excluded warmup
and five completed measured trials per workload: 20 measured trials in total.
The earlier candidate records in `search-index-results.json` are not included.
Every trial starts with a fresh context, waits for host startup
to settle, then searches entry contents for `__no_synthetic_match__` to populate
the search index and hide all results. The second query, `entry 00001`, uses the
populated index and returns one entry per book. Both searches issue zero new
World Info reads and retain all 200 or 10,000 drawer rows in the DOM. All measured
trials completed with their expected counts and no uncaught browser errors.

| Workload | Search and completion marker | Baseline median | Candidate median | Change |
| --- | --- | ---: | ---: | ---: |
| 200 entries | First query, DOM complete | 132.9 ms | 140.4 ms | +5.6% |
| 200 entries | First query, presentation opportunity | 149.4 ms | 164.2 ms | +9.9% |
| 200 entries | Second query, DOM complete | 127.8 ms | 136.6 ms | +6.9% |
| 200 entries | Second query, presentation opportunity | 138.4 ms | 145.7 ms | +5.3% |
| 10,000 entries | First query, DOM complete | 472.3 ms | 1,178.0 ms | +149.4% |
| 10,000 entries | First query, presentation opportunity | 1,136.5 ms | 1,283.8 ms | +13.0% |
| 10,000 entries | Second query, DOM complete | 138.2 ms | 230.3 ms | +66.6% |
| 10,000 entries | Second query, presentation opportunity | 253.3 ms | 308.6 ms | +21.8% |

The first-query Long Task statistics are read again after the presentation and
keyboard observers have had time to deliver, while retaining the original
input-to-DOM-completion interval for task admission. A task whose start is in
that interval contributes its full duration even if it ends later. That is why
a reported task can exceed the DOM-completion duration. Second-query task
statistics retain the original immediate sampling behavior; the added
presentation marker does not retroactively complete their observer delivery.

For the medium first query, the median reported longest task was 930 ms for
baseline and 69 ms for candidate, and median total reported long-task time was
930 and 69 ms. The median per-run maximum timer delay was still 983.1 versus
1,083.0 ms. These mixed diagnostics make the trusted keyboard probe useful as a
separate check of whether input can be handled during the scan.

| 10,000-entry first-query keyboard probe | Baseline | Candidate |
| --- | ---: | ---: |
| Trials with trusted key start after debounce and before query completion | 5 / 5 | 5 / 5 |
| Trials with Event Timing observations | 4 / 5 | 5 / 5 |
| Median maximum input delay per observed trial | 1,033.6 ms | 70.3 ms |
| Observed per-trial maximum input-delay range | 912.9–1,164.7 ms | 0.3–75.0 ms |
| Median Playwright keydown/up round trip, all five trials | 997.6 ms | 78.7 ms |

Input delay is `processingStart - startTime` for observed trusted keyboard
events. The Event Timing medians use four baseline observations and five
candidate observations; the missing baseline observation is not assigned zero.
The keydown/up round trip includes automation transport and both key events, so
it is not interchangeable with Event Timing input delay. In this medium fixture,
input was handled much sooner by the candidate, while the search itself reached
its presentation opportunity 13.0% later. This is a measured responsiveness
tradeoff, not an overall search-speed improvement.

The 200-entry scan was too short for a comparable during-scan keyboard test:
trusted keys overlapped zero of five baseline scans and two of five candidate
scans. Event Timing reported only one trial for each variant.
Those control keyboard samples do not support a responsiveness comparison.

## 50,000-entry stress results

The clean single-book and many-book results come from
`remaining-stress-results.json`. The distributed baseline readiness timeout is
in `baseline-results.json`; distributed candidate cold samples and its table
timeout are the valid first scenario in `candidate-stress-results.json`.
Each reported cold median excludes one warmup and uses five completed measured
loads. A timeout is not entered into a median, and a phase not reached after a
timeout has no measured result.

| 50,000-entry distribution | Baseline cold result | Candidate cold result | Retained drawer nodes / book reads per completed load |
| --- | ---: | ---: | ---: |
| 100 books × 500 entries | Readiness timed out at 180 s; no completed sample | 6,438.9 ms, n = 5 | 651,131 / 100 |
| 1 book × 50,000 entries | 23,408.3 ms, n = 5 | 8,119.3 ms, n = 5 | 650,141 / 1, both variants |
| 1,000 books × 50 entries | Cold load timed out at 180 s; no completed sample | 10,511.9 ms, n = 5 | 660,131 / 1,000 |

Every completed cold sample retained all 50,000 entry rows. The completed
single-book comparison improved cold time by 65.3%. The two baseline loading
timeouts preclude a numerical speedup comparison for their distributions. They
also prevented those baseline runs from reaching the search and table phases.

| Distribution and variant | Entry query | Name-only query restoring all rows | Entry Manager table/filter stress attempt |
| --- | --- | --- | --- |
| 100 books, candidate | 1,243.3 ms median, n = 5; 100 results | 11,301.5 ms median, n = 5; 50,000 rows restored | Timed out at 30 s; no completed table sample |
| 1 book, baseline | Complete search sequence timed out at 120 s; no completed query sample | Not completed | Not reached after search timeout |
| 1 book, candidate | Complete search sequence timed out at 120 s; no completed query sample | Not completed | Not reached after search timeout |
| 1,000 books, candidate | 1,929.1 ms median, n = 5; 1,000 results | 9,216.5 ms median, n = 5; 50,000 rows restored | Timed out at 30 s; no completed table sample |

Both completed candidate search series exclude one warmup and use five
measured queries of each type. The final distributed search-only rerun is in
`candidate-distributed-final-search-results.json`; it has no errors and replaces
the prior query series that predates the final refinement. That rerun's single
cold sample is a warmup and is not substituted for the five-sample cold median.
The entry query is `entry 00001`; the following name-only query is `STWID Perf`.
These warm-query times include the normal debounce and use DOM completion
markers, not the presentation-opportunity or keyboard protocol used for the
normal-workload search comparison above.

The distributed candidate's median per-run maximum timer delay was 1,109.9 ms
for entry search and 10,988.7 ms for name-only restoration; the many-book
candidate's values were 1,785.8 and 8,875.2 ms. The cold-load maximum timer-delay
medians were 3,605.1 ms for the distributed candidate, 2,769.3 versus 4,930.2 ms
for the single-book comparison, and 5,575.0 ms for the many-book candidate.
Faster loading does not eliminate these large-DOM blocking periods. No completed
50,000-row Entry Manager table is claimed, and the single-book search timeout
remains an unresolved stress limit.

## Functional regression validation

Run `integration.mjs` after benchmarks finish to exercise the actual drawer,
editor, search, update batching, selection, drag transfer, and Entry Manager
controls. All 11 cases passed with no uncaught browser errors, including real host
save acknowledgement, dirty-editor protection, public `jumpToEntry` navigation
to UID zero and refusal to navigate away from dirty edits, latest-payload update
batching, query reconciliation, table cancellation, range selection, drag-copy, and
drag-move. Drag events exercise the installed browser listeners with
`DragEvent`/`DataTransfer`, rather than operating-system pointer trajectories.

The final built-in Node suite passed all 81 tests with no failures. Syntax
checks passed for all 72
JavaScript files under `src`, `tests`, and the extension entry point, and
`git diff --check` passed. Failed-save recovery is covered with rejecting host
operations in the isolated tests: the supplied host does not reject an HTTP 500
response from `saveWorldInfo`, so returning HTTP 500 from a fixture route would
not test that failure contract correctly.
