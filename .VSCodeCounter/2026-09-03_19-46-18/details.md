# Details

Date : 2026-09-03 19:46:18

Directory d:\\my-project\\butler-pro\\client

Total : 52 files,  6632 codes, 204 comments, 454 blanks, all 7290 lines

[Summary](results.md) / Details / [Diff Summary](diff.md) / [Diff Details](diff-details.md)

## Files
| filename | language | code | comment | blank | total |
| :--- | :--- | ---: | ---: | ---: | ---: |
| [client/index.html](/client/index.html) | HTML | 12 | 0 | 1 | 13 |
| [client/package.json](/client/package.json) | JSON | 32 | 0 | 1 | 33 |
| [client/src/App.tsx](/client/src/App.tsx) | TypeScript JSX | 28 | 1 | 5 | 34 |
| [client/src/api/auth.ts](/client/src/api/auth.ts) | TypeScript | 27 | 1 | 2 | 30 |
| [client/src/api/client.ts](/client/src/api/client.ts) | TypeScript | 63 | 4 | 6 | 73 |
| [client/src/api/fund.ts](/client/src/api/fund.ts) | TypeScript | 12 | 1 | 2 | 15 |
| [client/src/api/message-bridge.ts](/client/src/api/message-bridge.ts) | TypeScript | 8 | 5 | 4 | 17 |
| [client/src/api/product.ts](/client/src/api/product.ts) | TypeScript | 50 | 3 | 5 | 58 |
| [client/src/api/purchase.ts](/client/src/api/purchase.ts) | TypeScript | 17 | 2 | 3 | 22 |
| [client/src/api/sales.ts](/client/src/api/sales.ts) | TypeScript | 16 | 2 | 3 | 21 |
| [client/src/api/system.ts](/client/src/api/system.ts) | TypeScript | 22 | 1 | 3 | 26 |
| [client/src/components/catalog-page.tsx](/client/src/components/catalog-page.tsx) | TypeScript JSX | 147 | 11 | 10 | 168 |
| [client/src/components/error-boundary.tsx](/client/src/components/error-boundary.tsx) | TypeScript JSX | 37 | 1 | 7 | 45 |
| [client/src/components/main-layout.tsx](/client/src/components/main-layout.tsx) | TypeScript JSX | 172 | 4 | 16 | 192 |
| [client/src/components/placeholder.tsx](/client/src/components/placeholder.tsx) | TypeScript JSX | 11 | 1 | 2 | 14 |
| [client/src/config/menu.tsx](/client/src/config/menu.tsx) | TypeScript JSX | 184 | 6 | 5 | 195 |
| [client/src/hooks/use-debounced.ts](/client/src/hooks/use-debounced.ts) | TypeScript | 9 | 1 | 2 | 12 |
| [client/src/hooks/usePermission.ts](/client/src/hooks/usePermission.ts) | TypeScript | 9 | 5 | 2 | 16 |
| [client/src/index.css](/client/src/index.css) | PostCSS | 152 | 3 | 21 | 176 |
| [client/src/main.tsx](/client/src/main.tsx) | TypeScript JSX | 16 | 0 | 2 | 18 |
| [client/src/pages/change-password.tsx](/client/src/pages/change-password.tsx) | TypeScript JSX | 81 | 2 | 4 | 87 |
| [client/src/pages/dashboard.tsx](/client/src/pages/dashboard.tsx) | TypeScript JSX | 34 | 1 | 3 | 38 |
| [client/src/pages/fund/balance-page.tsx](/client/src/pages/fund/balance-page.tsx) | TypeScript JSX | 130 | 4 | 8 | 142 |
| [client/src/pages/fund/payable.tsx](/client/src/pages/fund/payable.tsx) | TypeScript JSX | 4 | 0 | 2 | 6 |
| [client/src/pages/fund/receivable.tsx](/client/src/pages/fund/receivable.tsx) | TypeScript JSX | 4 | 0 | 2 | 6 |
| [client/src/pages/fund/records.tsx](/client/src/pages/fund/records.tsx) | TypeScript JSX | 309 | 5 | 16 | 330 |
| [client/src/pages/login.tsx](/client/src/pages/login.tsx) | TypeScript JSX | 69 | 0 | 4 | 73 |
| [client/src/pages/product/brand.tsx](/client/src/pages/product/brand.tsx) | TypeScript JSX | 33 | 0 | 3 | 36 |
| [client/src/pages/product/category.tsx](/client/src/pages/product/category.tsx) | TypeScript JSX | 215 | 9 | 13 | 237 |
| [client/src/pages/product/customer.tsx](/client/src/pages/product/customer.tsx) | TypeScript JSX | 188 | 4 | 14 | 206 |
| [client/src/pages/product/import-modal.tsx](/client/src/pages/product/import-modal.tsx) | TypeScript JSX | 252 | 10 | 16 | 278 |
| [client/src/pages/product/list.tsx](/client/src/pages/product/list.tsx) | TypeScript JSX | 571 | 13 | 37 | 621 |
| [client/src/pages/product/supplier.tsx](/client/src/pages/product/supplier.tsx) | TypeScript JSX | 218 | 4 | 14 | 236 |
| [client/src/pages/product/unit.tsx](/client/src/pages/product/unit.tsx) | TypeScript JSX | 32 | 0 | 3 | 35 |
| [client/src/pages/purchase/confirm.tsx](/client/src/pages/purchase/confirm.tsx) | TypeScript JSX | 175 | 7 | 13 | 195 |
| [client/src/pages/purchase/form.tsx](/client/src/pages/purchase/form.tsx) | TypeScript JSX | 236 | 12 | 16 | 264 |
| [client/src/pages/purchase/list.tsx](/client/src/pages/purchase/list.tsx) | TypeScript JSX | 481 | 6 | 21 | 508 |
| [client/src/pages/purchase/return.tsx](/client/src/pages/purchase/return.tsx) | TypeScript JSX | 308 | 8 | 18 | 334 |
| [client/src/pages/sale/edit.tsx](/client/src/pages/sale/edit.tsx) | TypeScript JSX | 249 | 2 | 16 | 267 |
| [client/src/pages/sale/list.tsx](/client/src/pages/sale/list.tsx) | TypeScript JSX | 314 | 1 | 16 | 331 |
| [client/src/pages/sale/pos.tsx](/client/src/pages/sale/pos.tsx) | TypeScript JSX | 322 | 12 | 22 | 356 |
| [client/src/pages/sale/print-return.tsx](/client/src/pages/sale/print-return.tsx) | TypeScript JSX | 160 | 2 | 8 | 170 |
| [client/src/pages/sale/print.tsx](/client/src/pages/sale/print.tsx) | TypeScript JSX | 158 | 8 | 11 | 177 |
| [client/src/pages/sale/return.tsx](/client/src/pages/sale/return.tsx) | TypeScript JSX | 401 | 7 | 21 | 429 |
| [client/src/pages/system/log.tsx](/client/src/pages/system/log.tsx) | TypeScript JSX | 98 | 0 | 7 | 105 |
| [client/src/pages/system/user.tsx](/client/src/pages/system/user.tsx) | TypeScript JSX | 323 | 6 | 16 | 345 |
| [client/src/router.tsx](/client/src/router.tsx) | TypeScript JSX | 126 | 12 | 13 | 151 |
| [client/src/store/auth.ts](/client/src/store/auth.ts) | TypeScript | 25 | 2 | 4 | 31 |
| [client/src/utils/capital.ts](/client/src/utils/capital.ts) | TypeScript | 60 | 11 | 7 | 78 |
| [client/src/utils/format.ts](/client/src/utils/format.ts) | TypeScript | 4 | 1 | 1 | 6 |
| [client/tsconfig.json](/client/tsconfig.json) | JSON with Comments | 11 | 0 | 1 | 12 |
| [client/vite.config.ts](/client/vite.config.ts) | TypeScript | 17 | 3 | 2 | 22 |

[Summary](results.md) / Details / [Diff Summary](diff.md) / [Diff Details](diff-details.md)