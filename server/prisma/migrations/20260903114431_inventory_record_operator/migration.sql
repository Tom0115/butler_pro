-- AddForeignKey
ALTER TABLE "inventory_records" ADD CONSTRAINT "inventory_records_operator_id_fkey" FOREIGN KEY ("operator_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
