-- Häkchen „verstorben“ auch ohne Sterbedaten (rein ergänzend).
ALTER TABLE "Person" ADD COLUMN "deceased" BOOLEAN NOT NULL DEFAULT false;
