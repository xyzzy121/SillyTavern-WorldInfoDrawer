import {
  validateFolderName,
  getFolderBookNames,
  registerFolderName,
  removeFolderName,
  summarizeBookNames,
  setFolderInMetadata,
} from './book-folders.lorebook-folders.js';

const collectFailedBookOperations = async (bookNames, runBookOperation, buildFailureMessage) => {
  const failedBookNames = [];
  for (const bookName of bookNames) {
    try {
      const operationResult = await runBookOperation(bookName);
      if (operationResult === false || operationResult?.ok === false) {
        failedBookNames.push(bookName);
      }
    } catch (error) {
      console.warn(buildFailureMessage(bookName), error);
      failedBookNames.push(bookName);
    }
  }
  return failedBookNames;
};

const moveBooksOutOfFolder = async (bookNames, menuActions, folderName) => {
  return collectFailedBookOperations(
    bookNames,
    (bookName) => menuActions.setBookFolder(bookName, null),
    (bookName) => `[STWID] Failed to move "${bookName}" out of folder "${folderName}"`,
  );
};

const setFolderBooksActive = async (bookNames, isActive, onWorldInfoChange) => {
  const select = document.querySelector('#world_info');
  if (!select) return;
  const targets = new Set(bookNames ?? []);
  for (const option of select.options) {
    if (!targets.has(option.textContent ?? '')) continue;
    option.selected = isActive;
  }
  onWorldInfoChange?.('__notSlashCommand__');
};

const createBookInFolder = async ({
  folderName,
  Popup,
  createNewWorldInfo,
  getFreeWorldName,
  loadWorldInfo,
  saveWorldInfo,
  refreshList,
}) => {
  if (!Popup || !createNewWorldInfo || !loadWorldInfo || !saveWorldInfo) return null;
  const tempName = getFreeWorldName?.() ?? 'New World Info';
  const finalName = await Popup.show.input(
    'Create a new World Info',
    'Enter a name for the new file:',
    tempName,
  );
  if (!finalName) return null;
  const created = await createNewWorldInfo(finalName, { interactive: true });
  if (!created) return null;
  const newBookData = await loadWorldInfo(finalName);
  if (!newBookData || typeof newBookData !== 'object') {
    console.warn(`[STWID] Failed to load newly created book "${finalName}" for folder assignment.`);
    toastr.warning(
      `Created "${finalName}", but it could not be placed into folder "${folderName}". You can move it manually.`,
    );
    await refreshList?.();
    return finalName;
  }
  const metadata = newBookData.metadata ?? {};
  const folderAssignmentResult = setFolderInMetadata(metadata, folderName);
  if (!folderAssignmentResult.ok) return null;
  newBookData.metadata = metadata;
  await saveWorldInfo(finalName, newBookData, true);
  registerFolderName(folderName);
  await refreshList?.();
  return finalName;
};

const renameFolderAction = async ({ folderName, menuActions }) => {
  const Popup = menuActions?.Popup;
  if (!Popup) return;
  const nextName = await Popup.show.input('Rename folder', 'Enter a new folder name:', folderName);
  if (!nextName) return;
  const { normalized, isValid } = validateFolderName(nextName);
  if (!normalized) {
    toastr.warning('Folder name cannot be empty.');
    return;
  }
  if (!isValid) {
    toastr.error('Folder names cannot include "/".');
    return;
  }
  if (normalized === folderName) return;
  const bookNames = getFolderBookNames(menuActions.cache, folderName);
  const failedBookNames = await collectFailedBookOperations(
    bookNames,
    (bookName) => menuActions.setBookFolder(bookName, normalized),
    (bookName) => `[STWID] Failed to move "${bookName}" while renaming folder "${folderName}"`,
  );
  const movedCount = Math.max(bookNames.length - failedBookNames.length, 0);
  if (movedCount > 0) {
    registerFolderName(normalized);
  }
  if (!failedBookNames.length) {
    removeFolderName(folderName);
  } else {
    toastr.warning(
      `Folder rename partially completed (${movedCount}/${bookNames.length} books moved). Failed: ${summarizeBookNames(failedBookNames)}.`,
    );
  }
  await menuActions.refreshList?.();
};

const importFolderAction = ({ folderName, menuActions }) =>
  menuActions?.openImportDialog?.(folderName);

const exportFolderAction = ({ folderName, menuActions }) => {
  if (!menuActions?.download || !menuActions?.buildSavePayload) return;
  const bookNames = getFolderBookNames(menuActions.cache, folderName);
  const payload = { books: {} };
  for (const bookName of bookNames) {
    payload.books[bookName] = menuActions.buildSavePayload(bookName);
  }
  menuActions.download(JSON.stringify(payload), folderName, 'application/json');
};

const entryManagerFolderAction = ({ folderName, menuActions }) => {
  const visibleScope =
    menuActions.getBookVisibilityScope?.() ?? menuActions.getSelectedWorldInfo?.() ?? [];
  const visibleLookup = new Set(visibleScope);
  const bookNames = getFolderBookNames(menuActions.cache, folderName).filter((name) =>
    visibleLookup.has(name) && !menuActions.isPrimaryBookHidden?.(name),
  );
  menuActions.openEntryManager?.(null, bookNames, { folderName });
};

const deleteFolderAction = async ({ folderName, menuActions }) => {
  const Popup = menuActions?.Popup;
  if (!Popup) return;
  // POPUP_RESULT comes from the SillyTavern context, threaded down alongside
  // Popup. Without it we cannot tell the three answers apart, so fail safe and
  // touch nothing rather than guess at the destructive branch.
  const POPUP_RESULT = menuActions?.POPUP_RESULT;
  if (!POPUP_RESULT) {
    console.warn('[STWID] POPUP_RESULT is unavailable; aborting folder delete.');
    return;
  }
  const bookNames = getFolderBookNames(menuActions.cache, folderName);
  const isHidden = (name) => Boolean(menuActions.isPrimaryBookHidden?.(name));
  const hiddenNames = new Set(bookNames.filter(isHidden));
  const confirmResult = await Popup.show.confirm(
    `Delete folder: ${folderName}?`,
    `This folder contains ${bookNames.length} ${bookNames.length === 1 ? 'book' : 'books'}, ` +
      `including ${hiddenNames.size} hidden primary ${hiddenNames.size === 1 ? 'lorebook' : 'lorebooks'}. ` +
      'Choose what to do with all of them.',
    {
      okButton: 'Move books out',
      cancelButton: 'Cancel',
      defaultResult: POPUP_RESULT.AFFIRMATIVE,
      customButtons: [{ text: 'Delete books', result: POPUP_RESULT.CUSTOM1, appendAtEnd: true }],
    },
  );
  const shouldDeleteBooks = confirmResult === POPUP_RESULT.CUSTOM1;
  const shouldMoveBooksOut = confirmResult === POPUP_RESULT.AFFIRMATIVE;
  // Cancel and dismiss both land here: no folder removed, no book written.
  if (!shouldDeleteBooks && !shouldMoveBooksOut) return;
  // A same-count substitution is still a different set of books than the
  // user confirmed. A cache refresh can also change their insertion order.
  const currentNames = new Set(getFolderBookNames(menuActions.cache, folderName));
  if (bookNames.length !== currentNames.size ||
      bookNames.some((name) => !currentNames.has(name) || isHidden(name) !== hiddenNames.has(name))) {
    toastr.warning('Folder membership or primary lorebook visibility changed. Review the folder and try again.');
    return;
  }
  let failedBookNames = [];
  if (shouldDeleteBooks) {
    failedBookNames = await collectFailedBookOperations(
      bookNames,
      (bookName) => menuActions.deleteBook?.(bookName, { skipConfirm: true }) ?? true,
      (bookName) => `[STWID] Failed to delete "${bookName}" while deleting folder "${folderName}"`,
    );
  } else {
    failedBookNames = await moveBooksOutOfFolder(bookNames, menuActions, folderName);
  }
  if (!failedBookNames.length) {
    removeFolderName(folderName);
  } else {
    const completedCount = Math.max(bookNames.length - failedBookNames.length, 0);
    const action = shouldDeleteBooks ? 'deleted' : 'moved out';
    toastr.warning(
      `Folder delete partially completed (${completedCount}/${bookNames.length} books ${action}). Failed: ${summarizeBookNames(failedBookNames)}. Folder was kept.`,
    );
  }
  await menuActions.refreshList?.();
};

export {
  setFolderBooksActive,
  createBookInFolder,
  renameFolderAction,
  importFolderAction,
  exportFolderAction,
  entryManagerFolderAction,
  deleteFolderAction,
};
