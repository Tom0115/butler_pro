# Details

Date : 2026-09-03 20:11:15

Directory d:\\my-project\\butler-pro\\server

Total : 82 files,  7065 codes, 651 comments, 781 blanks, all 8497 lines

[Summary](results.md) / Details / [Diff Summary](diff.md) / [Diff Details](diff-details.md)

## Files
| filename | language | code | comment | blank | total |
| :--- | :--- | ---: | ---: | ---: | ---: |
| [server/nest-cli.json](/server/nest-cli.json) | JSON | 9 | 0 | 1 | 10 |
| [server/package.json](/server/package.json) | JSON | 39 | 0 | 1 | 40 |
| [server/prisma.config.ts](/server/prisma.config.ts) | TypeScript | 12 | 2 | 2 | 16 |
| [server/prisma/migrations/20260831114927\_init\_users\_roles/migration.sql](/server/prisma/migrations/20260831114927_init_users_roles/migration.sql) | MS SQL | 26 | 6 | 8 | 40 |
| [server/prisma/migrations/20260831115255\_add\_must\_change\_password/migration.sql](/server/prisma/migrations/20260831115255_add_must_change_password/migration.sql) | MS SQL | 1 | 1 | 1 | 3 |
| [server/prisma/migrations/20260831144023\_add\_operation\_logs/migration.sql](/server/prisma/migrations/20260831144023_add_operation_logs/migration.sql) | MS SQL | 15 | 3 | 4 | 22 |
| [server/prisma/migrations/20260831160000\_user\_status\_enum/migration.sql](/server/prisma/migrations/20260831160000_user_status_enum/migration.sql) | MS SQL | 6 | 1 | 2 | 9 |
| [server/prisma/migrations/20260831170000\_add\_brands\_units/migration.sql](/server/prisma/migrations/20260831170000_add_brands_units/migration.sql) | MS SQL | 21 | 4 | 4 | 29 |
| [server/prisma/migrations/20260901123815\_add\_token\_version/migration.sql](/server/prisma/migrations/20260901123815_add_token_version/migration.sql) | MS SQL | 5 | 5 | 5 | 15 |
| [server/prisma/migrations/20260901140000\_add\_categories/migration.sql](/server/prisma/migrations/20260901140000_add_categories/migration.sql) | MS SQL | 13 | 3 | 3 | 19 |
| [server/prisma/migrations/20260902064507\_product\_inventory/migration.sql](/server/prisma/migrations/20260902064507_product_inventory/migration.sql) | MS SQL | 59 | 18 | 21 | 98 |
| [server/prisma/migrations/20260902115536\_partner\_tables/migration.sql](/server/prisma/migrations/20260902115536_partner_tables/migration.sql) | MS SQL | 25 | 5 | 7 | 37 |
| [server/prisma/migrations/20260902131052\_product\_default\_supplier\_idx/migration.sql](/server/prisma/migrations/20260902131052_product_default_supplier_idx/migration.sql) | MS SQL | 1 | 1 | 1 | 3 |
| [server/prisma/migrations/20260902154552\_purchase\_tables/migration.sql](/server/prisma/migrations/20260902154552_purchase_tables/migration.sql) | MS SQL | 78 | 28 | 32 | 138 |
| [server/prisma/migrations/20260903043141\_purchase\_return\_tables/migration.sql](/server/prisma/migrations/20260903043141_purchase_return_tables/migration.sql) | MS SQL | 33 | 13 | 15 | 61 |
| [server/prisma/migrations/20260903052403\_sales\_tables/migration.sql](/server/prisma/migrations/20260903052403_sales_tables/migration.sql) | MS SQL | 45 | 15 | 17 | 77 |
| [server/prisma/migrations/20260903101756\_sale\_return\_tables/migration.sql](/server/prisma/migrations/20260903101756_sale_return_tables/migration.sql) | MS SQL | 43 | 14 | 16 | 73 |
| [server/prisma/migrations/20260903105423\_fund\_stocktake\_tables/migration.sql](/server/prisma/migrations/20260903105423_fund_stocktake_tables/migration.sql) | MS SQL | 52 | 18 | 21 | 91 |
| [server/prisma/migrations/20260903113746\_stocktake\_confirmer/migration.sql](/server/prisma/migrations/20260903113746_stocktake_confirmer/migration.sql) | MS SQL | 1 | 1 | 1 | 3 |
| [server/prisma/migrations/20260903114431\_inventory\_record\_operator/migration.sql](/server/prisma/migrations/20260903114431_inventory_record_operator/migration.sql) | MS SQL | 1 | 1 | 1 | 3 |
| [server/prisma/schema.prisma](/server/prisma/schema.prisma) | Prisma | 488 | 42 | 66 | 596 |
| [server/prisma/seed.ts](/server/prisma/seed.ts) | TypeScript | 52 | 5 | 9 | 66 |
| [server/src/app.module.ts](/server/src/app.module.ts) | TypeScript | 36 | 0 | 2 | 38 |
| [server/src/common/exceptions/biz.exception.ts](/server/src/common/exceptions/biz.exception.ts) | TypeScript | 10 | 1 | 2 | 13 |
| [server/src/common/filters/http-exception.filter.ts](/server/src/common/filters/http-exception.filter.ts) | TypeScript | 96 | 8 | 6 | 110 |
| [server/src/common/interceptors/response.interceptor.ts](/server/src/common/interceptors/response.interceptor.ts) | TypeScript | 14 | 4 | 2 | 20 |
| [server/src/common/logger/index.ts](/server/src/common/logger/index.ts) | TypeScript | 12 | 4 | 3 | 19 |
| [server/src/common/logger/request-context.ts](/server/src/common/logger/request-context.ts) | TypeScript | 8 | 1 | 4 | 13 |
| [server/src/common/middleware/request-id.middleware.ts](/server/src/common/middleware/request-id.middleware.ts) | TypeScript | 12 | 4 | 2 | 18 |
| [server/src/common/pipes/zod-validation.pipe.ts](/server/src/common/pipes/zod-validation.pipe.ts) | TypeScript | 23 | 4 | 3 | 30 |
| [server/src/common/prisma/guard-db.ts](/server/src/common/prisma/guard-db.ts) | TypeScript | 36 | 14 | 5 | 55 |
| [server/src/common/utils/crypto.ts](/server/src/common/utils/crypto.ts) | TypeScript | 5 | 1 | 2 | 8 |
| [server/src/common/utils/date.ts](/server/src/common/utils/date.ts) | TypeScript | 11 | 1 | 2 | 14 |
| [server/src/common/utils/money.test.ts](/server/src/common/utils/money.test.ts) | TypeScript | 123 | 6 | 23 | 152 |
| [server/src/common/utils/money.ts](/server/src/common/utils/money.ts) | TypeScript | 102 | 40 | 22 | 164 |
| [server/src/common/utils/order-no.ts](/server/src/common/utils/order-no.ts) | TypeScript | 40 | 15 | 8 | 63 |
| [server/src/config/configuration.ts](/server/src/config/configuration.ts) | TypeScript | 16 | 3 | 1 | 20 |
| [server/src/main.ts](/server/src/main.ts) | TypeScript | 22 | 3 | 6 | 31 |
| [server/src/modules/auth/auth.controller.ts](/server/src/modules/auth/auth.controller.ts) | TypeScript | 41 | 0 | 5 | 46 |
| [server/src/modules/auth/auth.decorators.ts](/server/src/modules/auth/auth.decorators.ts) | TypeScript | 18 | 8 | 5 | 31 |
| [server/src/modules/auth/auth.module.ts](/server/src/modules/auth/auth.module.ts) | TypeScript | 20 | 0 | 2 | 22 |
| [server/src/modules/auth/auth.service.ts](/server/src/modules/auth/auth.service.ts) | TypeScript | 171 | 7 | 15 | 193 |
| [server/src/modules/auth/guards/jwt-auth.guard.ts](/server/src/modules/auth/guards/jwt-auth.guard.ts) | TypeScript | 48 | 7 | 6 | 61 |
| [server/src/modules/auth/guards/permissions.guard.ts](/server/src/modules/auth/guards/permissions.guard.ts) | TypeScript | 18 | 5 | 4 | 27 |
| [server/src/modules/fund/fund.controller.ts](/server/src/modules/fund/fund.controller.ts) | TypeScript | 74 | 4 | 10 | 88 |
| [server/src/modules/fund/fund.module.ts](/server/src/modules/fund/fund.module.ts) | TypeScript | 11 | 0 | 2 | 13 |
| [server/src/modules/fund/fund.service.ts](/server/src/modules/fund/fund.service.ts) | TypeScript | 440 | 29 | 27 | 496 |
| [server/src/modules/health/health.controller.ts](/server/src/modules/health/health.controller.ts) | TypeScript | 16 | 1 | 2 | 19 |
| [server/src/modules/inventory/inventory.controller.ts](/server/src/modules/inventory/inventory.controller.ts) | TypeScript | 95 | 4 | 13 | 112 |
| [server/src/modules/inventory/inventory.module.ts](/server/src/modules/inventory/inventory.module.ts) | TypeScript | 12 | 5 | 2 | 19 |
| [server/src/modules/inventory/inventory.service.ts](/server/src/modules/inventory/inventory.service.ts) | TypeScript | 165 | 21 | 15 | 201 |
| [server/src/modules/inventory/stocktake.service.ts](/server/src/modules/inventory/stocktake.service.ts) | TypeScript | 269 | 15 | 11 | 295 |
| [server/src/modules/prisma/prisma.module.ts](/server/src/modules/prisma/prisma.module.ts) | TypeScript | 16 | 1 | 2 | 19 |
| [server/src/modules/prisma/prisma.service.ts](/server/src/modules/prisma/prisma.service.ts) | TypeScript | 15 | 4 | 3 | 22 |
| [server/src/modules/product/catalog.controller.ts](/server/src/modules/product/catalog.controller.ts) | TypeScript | 146 | 2 | 15 | 163 |
| [server/src/modules/product/catalog.service.ts](/server/src/modules/product/catalog.service.ts) | TypeScript | 227 | 14 | 17 | 258 |
| [server/src/modules/product/category.service.ts](/server/src/modules/product/category.service.ts) | TypeScript | 149 | 9 | 7 | 165 |
| [server/src/modules/product/partner.controller.ts](/server/src/modules/product/partner.controller.ts) | TypeScript | 110 | 4 | 14 | 128 |
| [server/src/modules/product/partner.service.ts](/server/src/modules/product/partner.service.ts) | TypeScript | 279 | 10 | 16 | 305 |
| [server/src/modules/product/product.controller.ts](/server/src/modules/product/product.controller.ts) | TypeScript | 103 | 5 | 12 | 120 |
| [server/src/modules/product/product.module.ts](/server/src/modules/product/product.module.ts) | TypeScript | 15 | 0 | 2 | 17 |
| [server/src/modules/product/product.service.ts](/server/src/modules/product/product.service.ts) | TypeScript | 663 | 48 | 52 | 763 |
| [server/src/modules/product/search-text.test.ts](/server/src/modules/product/search-text.test.ts) | TypeScript | 50 | 4 | 8 | 62 |
| [server/src/modules/product/search-text.ts](/server/src/modules/product/search-text.ts) | TypeScript | 42 | 14 | 7 | 63 |
| [server/src/modules/purchase/purchase-calc.test.ts](/server/src/modules/purchase/purchase-calc.test.ts) | TypeScript | 45 | 7 | 10 | 62 |
| [server/src/modules/purchase/purchase-calc.ts](/server/src/modules/purchase/purchase-calc.ts) | TypeScript | 22 | 14 | 5 | 41 |
| [server/src/modules/purchase/purchase-return.service.ts](/server/src/modules/purchase/purchase-return.service.ts) | TypeScript | 207 | 9 | 13 | 229 |
| [server/src/modules/purchase/purchase.controller.ts](/server/src/modules/purchase/purchase.controller.ts) | TypeScript | 121 | 6 | 14 | 141 |
| [server/src/modules/purchase/purchase.module.ts](/server/src/modules/purchase/purchase.module.ts) | TypeScript | 11 | 0 | 2 | 13 |
| [server/src/modules/purchase/purchase.service.ts](/server/src/modules/purchase/purchase.service.ts) | TypeScript | 541 | 28 | 38 | 607 |
| [server/src/modules/sale/sale-return.service.ts](/server/src/modules/sale/sale-return.service.ts) | TypeScript | 257 | 12 | 13 | 282 |
| [server/src/modules/sale/sale.controller.ts](/server/src/modules/sale/sale.controller.ts) | TypeScript | 113 | 6 | 13 | 132 |
| [server/src/modules/sale/sale.module.ts](/server/src/modules/sale/sale.module.ts) | TypeScript | 12 | 0 | 2 | 14 |
| [server/src/modules/sale/sale.service.ts](/server/src/modules/sale/sale.service.ts) | TypeScript | 550 | 40 | 34 | 624 |
| [server/src/modules/system/log.service.ts](/server/src/modules/system/log.service.ts) | TypeScript | 40 | 0 | 3 | 43 |
| [server/src/modules/system/operation-log.module.ts](/server/src/modules/system/operation-log.module.ts) | TypeScript | 8 | 1 | 2 | 11 |
| [server/src/modules/system/operation-log.service.ts](/server/src/modules/system/operation-log.service.ts) | TypeScript | 36 | 4 | 4 | 44 |
| [server/src/modules/system/system.controller.ts](/server/src/modules/system/system.controller.ts) | TypeScript | 78 | 0 | 9 | 87 |
| [server/src/modules/system/system.module.ts](/server/src/modules/system/system.module.ts) | TypeScript | 11 | 0 | 2 | 13 |
| [server/src/modules/system/user.service.ts](/server/src/modules/system/user.service.ts) | TypeScript | 189 | 8 | 10 | 207 |
| [server/tsconfig.build.json](/server/tsconfig.build.json) | JSON | 4 | 0 | 1 | 5 |
| [server/tsconfig.json](/server/tsconfig.json) | JSON with Comments | 16 | 0 | 1 | 17 |

[Summary](results.md) / Details / [Diff Summary](diff.md) / [Diff Details](diff-details.md)