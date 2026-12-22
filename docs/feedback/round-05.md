# Feedback Round 5 — 2026-12-22

Source: Client bug report (Google Doc "Inventory Map Bug Report")

## Issues Reported

### 1. CSV import ignores warranty date and item type
- **Status:** Fixed
- **Root cause:** The importer looked for a "Warranty End" column but the export writes "WarrantyEnd". Types were lost when a comma in an earlier cell shifted the columns. The edit form also showed the wrong type when an item's type wasn't in the school's type list.
- **Fix:** New CSV reader in `src/lib/import-csv.ts`. Accepts common header names and Excel dates (day/month/year unless the file proves otherwise). Dates it can't read are listed before importing. The edit form now shows the item's real type.

### 2. Remarks turned into separate items
- **Status:** Fixed
- **Root cause:** The importer split the file on every line break and comma, even inside quoted cells.
- **Fix:** Same new reader; quoted commas, quotes and line breaks stay in their cell.
- **Existing junk items:** `scripts/list-import-junk.sql` lists them (read only). Delete by id after the list is approved.

### 3. Return notes missing from Loan History
- **Status:** Fixed
- **Root cause:** The return API dropped the note. The "Received By" name was also dropped (sent as `returnedBy`) and replaced by the logged-in user.
- **Fix:** New `LoanEntry.returnNotes` column, shown as "Return notes". `notes` still holds the loan-out note. Notes typed before this fix were never saved and can't be recovered.

### 4. Deleting a room always moves items to Spare
- **Status:** Fixed
- **Root cause:** The dashboard discarded the chosen room. Moving a room to another section used the same call, so it also sent the room's items to Spare.
- **Fix:** The chosen room is sent and checked against existing rooms (upper/lower case ignored). Unknown names are rejected and nothing is deleted. Moving a room keeps its items.

### 5. CSV import duplicates existing items
- **Status:** Fixed
- **Root cause:** Only serial numbers were checked, so items without a serial were always added again.
- **Fix:** `src/lib/import-match.ts` matches by serial, then by label + asset code for items without one. Asset code alone is not used because many items share one or say "NIL". Matched items get their details updated; room, status and loan info never change, and blank cells never erase values. The import window shows what will be added and updated before anything is saved.
