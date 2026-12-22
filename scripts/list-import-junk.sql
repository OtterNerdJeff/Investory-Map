-- Lists items wrongly created by CSV imports before the round 5 fix.
-- READ ONLY: this file changes nothing.
--
--   remark-line   a line of another item's remark that became its own item
--   duplicate     a copy of an older item with no serial and the same details
--
-- has_history = true means someone has since used the item (faults, loans,
-- moves...), so check it by hand before deleting.
--
-- After the list is approved and a backup is taken, delete by id only:
--   DELETE FROM "Item" WHERE id IN ('...');
WITH blank_serial AS (
  SELECT * FROM "Item" WHERE coalesce(trim(serial), '') = ''
),
-- The old importer split text on line breaks and commas, and dropped quotes.
remark_parts AS (
  SELECT DISTINCT i.id, i."schoolId",
         trim(replace(split_part(line, ',', 1), '"', '')) AS part
  FROM "Item" i,
       regexp_split_to_table(coalesce(i.remark, '') || E'\n' || coalesce(i.comment, ''), E'\r?\n') AS line
  WHERE i.remark ~ E'\n' OR i.comment ~ E'\n'
),
junk AS (
  SELECT b.id, 'remark-line' AS reason
  FROM blank_serial b
  WHERE EXISTS (
    SELECT 1 FROM remark_parts p
    WHERE p."schoolId" = b."schoolId" AND p.id <> b.id
      AND p.part <> '' AND p.part = trim(b.label)
  )
),
dupes AS (
  SELECT id, 'duplicate' AS reason
  FROM (
    SELECT id, row_number() OVER (
      PARTITION BY "schoolId", trim(label), coalesce("assetCode", ''), type,
                   coalesce(brand, ''), coalesce(model, '')
      ORDER BY "createdAt", id
    ) AS n
    FROM blank_serial
    WHERE id NOT IN (SELECT id FROM junk)
  ) x
  WHERE n > 1
)
SELECT s.name AS school, f.reason, i.id, i.label, i.type, i.brand,
       i."locationName" AS room, i."createdAt"::date AS created,
       ( EXISTS (SELECT 1 FROM "Fault" x WHERE x."itemId" = i.id)
      OR EXISTS (SELECT 1 FROM "Repair" x WHERE x."itemId" = i.id)
      OR EXISTS (SELECT 1 FROM "LoanEntry" x WHERE x."itemId" = i.id)
      OR EXISTS (SELECT 1 FROM "MoveLogEntry" x WHERE x."itemId" = i.id)
      OR EXISTS (SELECT 1 FROM "FaultReport" x WHERE x."itemId" = i.id)
      OR EXISTS (SELECT 1 FROM "CondemnDoc" x WHERE x."itemId" = i.id)) AS has_history
FROM (SELECT * FROM junk UNION ALL SELECT * FROM dupes) f
JOIN "Item" i ON i.id = f.id
JOIN "School" s ON s.id = i."schoolId"
ORDER BY s.name, f.reason, i.label, i."createdAt";
