WITH ranked AS (
    SELECT "id", row_number() OVER (PARTITION BY "parent_id" ORDER BY "sort_order", "id") AS rn
    FROM "categories"
)
UPDATE "categories" AS c
SET "sort_order" = ranked.rn
FROM ranked
WHERE c."id" = ranked."id" AND c."sort_order" <> ranked.rn;

CREATE UNIQUE INDEX "categories_parent_sort_uidx" ON "categories" ("parent_id", "sort_order") WHERE "parent_id" IS NOT NULL;

CREATE UNIQUE INDEX "categories_root_sort_uidx" ON "categories" ("sort_order") WHERE "parent_id" IS NULL;
