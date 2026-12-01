/**
 *  make/db — the make database: a versioned snapshot of the product sheet, see snapshot.ts.
 */

export { MakeDb } from './MakeDb';
export {
    english, toEnglish, toEnglishSnapshot, isDutchSnapshot, rowsToEnglish, settingsToEnglish, settingName, tableName,
    outputsToEnglish, englishId, englishQuantities, renamedNote, RENAMED_SINCE,
} from './english';
export { DUTCH, type VocabularyKind } from './vocabulary';
export {
    MAKE_DB_FORMAT, MAKE_DB_TABLES, MAKE_DB_SETTINGS,
    validateSnapshot, snapshotFromTables, nextVersion, compareVersions,
    type MakeDbSnapshot, type MakeDbSource, type MakeDbRow, type MakeDbTableName, type MakeDbIssue,
} from './snapshot';
