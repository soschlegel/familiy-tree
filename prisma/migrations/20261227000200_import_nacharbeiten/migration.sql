-- Offene Nacharbeiten eines GEDCOM-Imports (gewählte Löschungen, Fotos), damit
-- sie nach einem Neustart des Servers nachgeholt werden können. NULL = nichts
-- offen. Rein ergänzend, keine Daten.

-- AlterTable
ALTER TABLE "ImportBatch" ADD COLUMN "followUp" JSONB;
