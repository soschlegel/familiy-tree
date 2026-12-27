-- Index auf den Hauptscan einer Quelle (Source.mediaId): Bild → Quelle für
-- Rechte und Aufräumen, SetNull beim Löschen eines Bildes. Rein ergänzend,
-- keine Daten.

-- CreateIndex
CREATE INDEX "Source_mediaId_idx" ON "Source"("mediaId");

