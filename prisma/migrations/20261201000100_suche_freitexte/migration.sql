-- Suche über die Freitexte (lib/search/): Tabelle SearchChunk mit Abschnitten,
-- Volltext (tsvector, GIN) und Vektor (bytea). Rein ergänzend: nur neue Tabelle,
-- Indizes und Fremdschlüssel (Cascade auf die Träger); keine Daten — den
-- Bestand indexiert die App nach dem Start im Hintergrund (lib/search/sync.ts).

-- CreateTable
CREATE TABLE "SearchChunk" (
    "id" SERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "personId" TEXT,
    "personNameId" TEXT,
    "eventId" TEXT,
    "relationshipId" TEXT,
    "sourceId" TEXT,
    "citationId" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "content" TEXT NOT NULL,
    "context" TEXT,
    "docHash" TEXT NOT NULL,
    "ownerPersonId" TEXT,
    "ownerRelationshipId" TEXT,
    "tsv" tsvector,
    "embedding" BYTEA,
    "embeddedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SearchChunk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SearchChunk_personId_idx" ON "SearchChunk"("personId");

-- CreateIndex
CREATE INDEX "SearchChunk_personNameId_idx" ON "SearchChunk"("personNameId");

-- CreateIndex
CREATE INDEX "SearchChunk_eventId_idx" ON "SearchChunk"("eventId");

-- CreateIndex
CREATE INDEX "SearchChunk_relationshipId_idx" ON "SearchChunk"("relationshipId");

-- CreateIndex
CREATE INDEX "SearchChunk_sourceId_idx" ON "SearchChunk"("sourceId");

-- CreateIndex
CREATE INDEX "SearchChunk_citationId_idx" ON "SearchChunk"("citationId");

-- CreateIndex
CREATE INDEX "SearchChunk_ownerPersonId_kind_id_idx" ON "SearchChunk"("ownerPersonId", "kind", "id");

-- CreateIndex
CREATE INDEX "SearchChunk_ownerRelationshipId_kind_id_idx" ON "SearchChunk"("ownerRelationshipId", "kind", "id");

-- CreateIndex
CREATE INDEX "SearchChunk_tsv_idx" ON "SearchChunk" USING GIN ("tsv");

-- AddForeignKey
ALTER TABLE "SearchChunk" ADD CONSTRAINT "SearchChunk_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchChunk" ADD CONSTRAINT "SearchChunk_personNameId_fkey" FOREIGN KEY ("personNameId") REFERENCES "PersonName"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchChunk" ADD CONSTRAINT "SearchChunk_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchChunk" ADD CONSTRAINT "SearchChunk_relationshipId_fkey" FOREIGN KEY ("relationshipId") REFERENCES "Relationship"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchChunk" ADD CONSTRAINT "SearchChunk_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchChunk" ADD CONSTRAINT "SearchChunk_citationId_fkey" FOREIGN KEY ("citationId") REFERENCES "Citation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

