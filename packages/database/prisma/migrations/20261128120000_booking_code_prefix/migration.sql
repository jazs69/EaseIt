-- Booking codes become EST-<property code>-<six digits> (e.g. EST-31001-482137).
--
-- The code generator now reads `property_settings.bookingPrefix` (it used to
-- hardcode SFBOOKING_ and ignore the setting), so the default changes from
-- 'SFBOOKING_' to 'EST-'.
--
-- Effect on existing rows: a property still on the OLD DEFAULT, 'SFBOOKING_',
-- is moved to 'EST-'. A prefix a hotel chose for itself is left alone.
-- Existing reservations keep their codes; only new bookings use the format.
ALTER TABLE "property_settings" ALTER COLUMN "bookingPrefix" SET DEFAULT 'EST-';

UPDATE "property_settings" SET "bookingPrefix" = 'EST-' WHERE "bookingPrefix" = 'SFBOOKING_';
