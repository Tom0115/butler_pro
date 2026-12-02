-- [#手写 partial-index] 明细级同单同商品唯一兜底（应用层 assertNoDuplicateProductIds 的 DB 权威）；NULL=自定义行不参与
CREATE UNIQUE INDEX "sales_order_items_order_product_key"
  ON "public"."sales_order_items"("sales_order_id","product_id")
  WHERE "product_id" IS NOT NULL;

-- [#手写 partial-index] 退货明细同上
CREATE UNIQUE INDEX "sale_return_items_return_product_key"
  ON "public"."sale_return_items"("return_order_id","product_id")
  WHERE "product_id" IS NOT NULL;
