-- SE-05: erasing a guest's personal data on request.
--
-- 1. `personalDataErasedAt` on `reservation` and `reservation_guest`: when the
--    person's name, contact and ID details on that row were replaced. Null
--    for every existing row (nothing has been erased yet). It is what lets a
--    screen say "erased" rather than show a placeholder name as if it were a
--    guest, and what makes a second erasure a no-op.
-- 2. The `guest_data:erase` permission, held by the administrator templates
--    (the seed keeps both in sync too). Sensitive and irreversible.
--
-- Existing rows: two nullable columns, all NULL. One permission row and two
-- role_permission rows are added. No constraint, trigger or index changes.

ALTER TABLE "reservation" ADD COLUMN "personalDataErasedAt" TIMESTAMPTZ(6);
ALTER TABLE "reservation_guest" ADD COLUMN "personalDataErasedAt" TIMESTAMPTZ(6);

INSERT INTO "permission" ("id", "key", "label", "description", "category", "sensitive")
VALUES (gen_random_uuid(), 'guest_data:erase', 'Erase a guest''s personal data',
        'Answer a guest''s erasure request: remove their name, contact and ID details from past stays. Cannot be undone.',
        'ADMINISTRATION', true)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permission" ("roleId", "permissionId")
SELECT r."id", p."id"
  FROM "role" r CROSS JOIN "permission" p
 WHERE r."key" IN ('PROPERTY_ADMIN', 'SUPER_ADMIN') AND r."propertyId" IS NULL
   AND p."key" = 'guest_data:erase'
ON CONFLICT DO NOTHING;
