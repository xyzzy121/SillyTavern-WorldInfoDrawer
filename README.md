# World Info Drawer - A SillyTavern Extension

This is a forked version of LenAnderson's WorldInfoDrawer extension for SillyTavern. I've been using this extension since I discovered SillyTavern, but I felt it was missing some features that make working with lorebooks much easier.

## What this extension does

- Adds a full screen drawer layout for editing lorebook entries, so you can focus entirely on lore and worldbuilding.
- Provides one-click collapse/expand for all books and a quick refresh to pull the latest lorebook state without reloading the page.
- 📁 **LOREBOOK FOLDERS** for organizing your collection of lorebooks. You can create folders, export and import entire folder sets, and manage folder actions from a context menu.
- 📇 **ENTRY MANAGER** panel for mass updates. Drag to reorder entries, filter by strategy/position/recursion/outlet/automation ID/inclusion group, choose which columns to show, and bulk-apply changes in order.

## Installation

1. Paste this link into SillyTavern extensions panel:

   ```text
   https://github.com/xyzzy121/SillyTavern-WorldInfoDrawer
   ```

2. Restart SillyTavern.

### Install this local checkout

To install a local checkout, stop SillyTavern and copy its contents into your active profile's `data/<profile>/extensions/SillyTavern-WorldInfoDrawer` directory (`default-user` for the default profile). Keep `manifest.json`, `index.js`, `settings.html`, `style.css`, and the full `src` directory together.

If WorldInfoDrawer is already installed, replace its existing extension folder instead of adding a second copy. Shared installations may instead be under `public/scripts/extensions/third-party`; update that existing copy and keep only one WorldInfoDrawer installation active. Restart SillyTavern and reload the page after copying. See [VALIDATION.md](VALIDATION.md) for the checks performed on this update.

## Main features

### Primary character lorebooks

World Info Drawer 2.4.0 and [Hide Primary Lorebooks 1.1.0](https://github.com/xyzzy121/SillyTavern-HidePrimaryLorebooks) share one **Show primary character lorebooks** checkbox. Find it under **Visibility** on desktop or **Tools → Visibility** on a phone. If that tab is hidden, the checkbox stays available above the desktop book list or inside **Tools**. It starts unchecked on each page load. Both extensions work independently. With an older or disabled companion the Drawer keeps its usual filters.

While unchecked, the Drawer hides books used as primary lore by any character, including shared and active books. This applies to All Books, All Active, search, Select books, Add Lorebooks and Entry Manager. Checking the box makes primary books available under the other filters. A book linked only as additional lore stays eligible.

Visibility changes leave your active books, chat, character and persona assignments intact. All books remain available in SillyTavern's assignment menus. A direct link can still open a hidden entry. The Drawer continues to load the full library.

**Whole-folder commands include hidden books.** Rename, export, move out and delete use the complete membership. Delete Folder shows the total and hidden primary counts and defaults to moving books out. The folder activation toggle and Entry Manager use visible books. Changing visibility during a bulk edit can stop remaining saves. It cannot cancel a save already sent to SillyTavern.

### Using the Drawer on a phone

The compact layout applies automatically at widths up to 1,000 CSS pixels, including landscape and narrow desktop windows. It uses your existing settings and theme.

- **Search** stays above the list. Check **Entries** to include titles and keywords once you type two characters. The × clears your query. **Tools** groups lorebook, folder, visibility, sorting and settings controls. Its badge counts active filters, including hidden primary lorebooks. You can still hide individual tabs in Extension Settings.
- Open the **three-dot menu** beside a book or folder to see its full name and choose **New Entry** or **New Book in Folder**. The activation checkbox and expand button stay in the list.
- **Import several books** with **Tools → Lorebooks → Import Book**. To put them in a folder, use its **⋯ → Import Into Folder** menu. [See how replacements work](#import-several-lorebooks).
- **Move several books** with **Tools → Folders → Select books**. You can also start with **⋯ → Select book** on the first book. [See how the selection works](#move-several-books-to-one-folder).
- **Tap an entry’s text** to edit its title, primary keywords and content. Use **Focus** for more writing space. Expand the four sections below the content for activation, matching, recursion, timing and other settings. If changes haven’t saved, **Back to Books** keeps your draft open and shows a warning. The switch on an entry row toggles it. Its three-dot menu lets you edit, select or change strategy.
- **Check an entry** to start selecting. Tap other rows in the same book to add or remove them. For a range, select the first entry, tap **Range**, then tap the last one. This includes offscreen matches and skips filtered entries. Earlier selections survive a search. Tap **Range** again to cancel the pending range or **Done** to clear the selection.
- **Move**, **Copy** and **Delete** act on the entire selection. The bottom bar counts selected entries and shows how many are hidden by filters. The destination picker searches all available books independently of the Drawer search. Choose the current book with **Copy** to duplicate entries. Hidden primary books stay out of the picker. Delete always asks for confirmation on mobile. Move and Copy also ask when some selected entries are hidden.
- **Entry Manager** keeps column headings and entry names in view while you scroll. Use **Display** for columns, sorting, filters and rendering, **Find** to jump within matching entries, and **Bulk Edit** to change the selected matches. Closing Bulk Edit preserves unapplied values while Manager stays open. Tap **Move** to go up, down, first or last in the filtered order. You can also drag the grip.

Close a sheet using its ×, the backdrop or Escape. Scrolling the sheet keeps it open. See the [mobile screenshots and test instructions](tests/mobile/README.md).

### 🖥️ Better editing flow

- Edit in a full-screen World Info drawer so you can focus on writing instead of fighting a cramped panel.
- Manage many entries quickly with `Ctrl` click, `Shift` range select, and multi-select support.
- Move selected entries between lorebooks with less clicking and less scrolling.
- Use Book Visibility presets to control what appears in the list, with `All Books` as the default view.
- Hover book source icons to see which active character or persona is linked to that lorebook.

### Import several lorebooks

1. Choose **Lorebooks → Import Book** on desktop or **Tools → Lorebooks → Import Book** on a phone. To send every selected book to a particular folder, choose **⋯ → Import Into Folder** on that folder.
2. Select one or more SillyTavern lorebooks in the file picker and open them. On Android, try pressing and holding the first file, then tap the others. Some file pickers only offer single selection.
3. If a name already exists, choose **Replace** or **Skip** for that book. Two updates get two separate prompts. Other files keep uploading while you decide, even if you close the Drawer. If several files match the same book, pick one version first.

**Import Book** keeps an existing book in its current folder or leaves it unfiled. **Import Into Folder** places new books and approved replacements in the chosen folder. Replacements keep the original name, active status, character, chat and persona assignments, and Book Sort preference. The uploaded file supplies the entries and their manual order.

**Cancel remaining** stops queued uploads. Requests already sent can still finish. Choose **Review** for per-file results or **Retry failed** to retry interrupted transfers. If the original changed, you’ll be asked again. Save pending edits before retrying. Starting another import replaces the previous summary.

Select multiple files only for SillyTavern JSON lorebooks (`.json` or `.lorebook`). Import other supported formats one at a time. Use **Import Folder** for a folder export.

[See the replacement prompt and results on a phone](tests/mobile/README.md#importing-books-on-a-phone).

### 📁 Lorebook folders

- Organize your lorebooks into folders to keep large projects clean and easy to navigate.
- Import or export whole folder groups to move sets of books in one step.
- Use the top list controls to collapse or expand all folders at once.
- Use folder actions (rename, delete, export, import, create book) from one menu.
- Run Entry Manager on a single folder scope when you only want to reorder books in that folder.

#### Move several books to one folder

1. On desktop, choose **Folders → Select books**. On a phone, choose **Tools → Folders → Select books**. To start with a particular book checked, open its **⋯ → Select book** menu. This shortcut also works with the Folders tab hidden or Folder Grouping off.
2. Check books or tap their titles. A folder checkbox selects all matching books inside it, even when collapsed. A dash means only some matches are checked. Use the folder arrow to look inside. To select a range, choose the first book, then **Shift-click** the last on desktop or tap **Range** and the last book on a phone.
3. Choose **Move to folder**. Search for an existing folder or choose **New folder** and enter a name. Open **Review selected lorebooks** to check their names and current folders. The confirmation counts only books that need to move. If one of four checked books is already in that folder, choose **Move 3 books**.

**Select all** adds every book matching the current search and visibility filters, including books offscreen. Change the search to add more books. Earlier selections stay checked and the bar counts how many are hidden by the new filters. They still move. A primary book hidden by Hide Primary Lorebooks leaves the selection. **Clear** removes all selections. **Cancel** or **Escape** closes the picker and keeps your choices. **Done** exits selection mode.

Each book belongs to one folder. Moving it changes its folder metadata and leaves entries, activation, and chat, character and persona assignments intact. Save or discard entry edits before starting. If entries are selected, the Drawer asks before clearing that selection. A new folder is created only when you confirm. Saves run one book at a time. If SillyTavern reports a failed save, successful moves stay saved and you can use **Retry selected** for the remaining books.

If you already have the destination folder open, its **⋯ → Add Lorebooks…** action still works. Search by book or folder name, check individual books or use **Select visible**, then choose **Add selected**. The picker marks books already in that folder. **Clear selection** also clears choices hidden by the search.

[See the desktop and phone walkthrough](tests/mobile/README.md#moving-books-on-desktop-and-mobile).

### 📇 Entry Manager for bulk work

- View active entries in a table and reorder them with drag-and-drop.
- Choose your scope: all active books, one book, or one folder scope.
- Filter by strategy, position, recursion flags, outlet, automation ID, and inclusion group to find exactly what you need.

### Working with large lists

Under **Extension Settings → WorldInfo Drawer → Rendering**, choose **Auto** or **Full** separately for **Entry Manager** and **Expanded lorebooks**. Auto is the default. At 500 entries it starts rendering just the rows around the viewport, plus rows you are interacting with. Entry Manager counts its current scope. The Drawer counts entries across all visible, expanded books together. Collapsed books still load their data for search.

- In Entry Manager, click **Find** or press **Ctrl+Shift+F** (**Cmd+Shift+F** on Mac). Search the current filter results by book, title, displayed keys or visible column text. Enter `uid:0` for an exact UID. **Enter** moves forward, **Shift+Enter** goes back and **Escape** returns to your previous control.
- Selecting, filtering, sorting and applying a bulk edit still work across the entire eligible set. You can scroll away from an entry without losing its selection. In the Drawer, Shift-click includes entries between the two endpoints even if search hides them. Check the hidden count before confirming deletion.
- Browser Find (**Ctrl+F** or **Cmd+F**) can only see text present on the page. For one session, turn on **Show all rows** in Entry Manager's **Display** controls or the Drawer's **Lorebooks** tab. On mobile, open **Tools** to find it. If Lorebooks is hidden, the checkbox stays in Tools on mobile and above the book list on desktop. Close the Drawer or Manager to reset its override. Choose **Full** in settings to keep this behavior across sessions. Large lists will take longer to open.
- A direct link opens the requested entry even if your filters hide it. The filters and lorebook assignments stay unchanged. For a visible entry, the Drawer reveals its row when you return from the mobile editor.

### 🏷️ Fill empty titles

- Use `Fill empty titles` to auto-name entries that are still untitled, which makes large books easier to scan.

### 🔀 Custom sorting

- Set sorting per lorebook when different books need different organization.
- Or apply one global sorting override for a consistent order across all books.

## Screenshots

### Interface

<img width="960" height="471" alt="editing_entry" src="https://github.com/user-attachments/assets/a5cc31c5-c0a8-4a4d-a8c7-ae4c609c7a9a" />

### Individual Lorebook Menu

<img width="379" height="473" alt="individual_lorebook_menu" src="https://github.com/user-attachments/assets/2a1227a7-7ca1-4642-b671-d4265f462a3c" />

### Entry Manager

<img width="960" height="468" alt="order_helper" src="https://github.com/user-attachments/assets/d5d1f66f-bfa4-4548-b54c-d9da729b03d5" />

## To-do list

- Make the filter system easier to use.
- LOREBOOK TAGS: add a tag system to classify entries (for example: character description, secondary character, location, summary), filter by tags, and optionally enable/disable specific tags.
- Fix some CSS alignment issues.

## Must-have extensions (optional but recommended)

- https://github.com/aikohanasaki/SillyTavern-WorldInfoLocks
- https://github.com/LenAnderson/SillyTavern-WorldInfoBulkEdit
- https://github.com/aikohanasaki/SillyTavern-WorldInfoInfo

## Contributing

A warning: I have no idea what I'm doing with my life, and this was completely vibe coded using Codex. But it seems to work! I've been testing it for a while, and no console errors so far.

So if you find a bug or a potential issue, please tell me and I'll do my best to ask GPT 5.2 to fix it (or please do the git thing if you actually know something about coding and want to fix the issue yourself).

Please tell me if you have any ideas or suggestions as well. I think World Info is probably the best ST feature so far, and I've probably spent a very shameful amount of hours editing lore on this extension drawer. I'm very glad Lenny made this, and I hope more users become aware of this great extension.
