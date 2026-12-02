-- Favoriten: je Benutzer markierte Personen („nahe Verwandtschaft“) — rein
-- ergänzend: neue Tabelle mit Index und zwei Fremdschlüsseln (Cascade).
-- CreateTable
CREATE TABLE "PersonFavorite" (
    "userId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PersonFavorite_pkey" PRIMARY KEY ("userId","personId")
);

-- CreateIndex
CREATE INDEX "PersonFavorite_personId_idx" ON "PersonFavorite"("personId");

-- AddForeignKey
ALTER TABLE "PersonFavorite" ADD CONSTRAINT "PersonFavorite_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonFavorite" ADD CONSTRAINT "PersonFavorite_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

