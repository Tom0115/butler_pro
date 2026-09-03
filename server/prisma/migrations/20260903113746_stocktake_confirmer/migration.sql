-- AddForeignKey
ALTER TABLE "stocktakings" ADD CONSTRAINT "stocktakings_confirmed_by_fkey" FOREIGN KEY ("confirmed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
