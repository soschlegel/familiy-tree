-- Einmalige Upload-Adressen für Bilder (MCP-Werkzeug request_media_upload,
-- lib/services/media-uploads.ts): neue Tabelle mit Indizes und Fremdschlüsseln
-- (Cascade an Benutzer und Schlüssel). Rein ergänzend, keine Daten.

-- CreateTable
CREATE TABLE "MediaUploadTicket" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "apiTokenId" TEXT NOT NULL,
    "personIds" TEXT[],
    "relationshipIds" TEXT[],
    "eventIds" TEXT[],
    "citationIds" TEXT[],
    "sourceIds" TEXT[],
    "fileName" TEXT,
    "mimeType" TEXT,
    "caption" TEXT,
    "changeSetId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "MediaUploadTicket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MediaUploadTicket_tokenHash_key" ON "MediaUploadTicket"("tokenHash");

-- CreateIndex
CREATE INDEX "MediaUploadTicket_userId_idx" ON "MediaUploadTicket"("userId");

-- CreateIndex
CREATE INDEX "MediaUploadTicket_apiTokenId_idx" ON "MediaUploadTicket"("apiTokenId");

-- CreateIndex
CREATE INDEX "MediaUploadTicket_expiresAt_idx" ON "MediaUploadTicket"("expiresAt");

-- AddForeignKey
ALTER TABLE "MediaUploadTicket" ADD CONSTRAINT "MediaUploadTicket_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaUploadTicket" ADD CONSTRAINT "MediaUploadTicket_apiTokenId_fkey" FOREIGN KEY ("apiTokenId") REFERENCES "ApiToken"("id") ON DELETE CASCADE ON UPDATE CASCADE;
