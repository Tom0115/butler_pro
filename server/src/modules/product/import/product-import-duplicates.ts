import { ERR, IMPORT_DUPLICATE_POLICY, IMPORT_ISSUE_SEVERITY, PRODUCT_FIELD_LABELS, type ImportDuplicatePolicy, type ProductImportRowDto } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { manualCodeOf, type ImportAnalysisRow } from './product-import-analysis.js';
import {
  addImportIssue,
  detectFileDuplicates,
  fileDupKeyOf,
  importRowHasError,
  importRowHasWarning,
} from './import-rules.js';

type WorkRow = ImportAnalysisRow & { data: ProductImportRowDto };
type ImportDuplicateDb = Pick<Prisma.TransactionClient, '$queryRaw'>;

export async function applyExistingDuplicates(
  db: ImportDuplicateDb,
  works: readonly WorkRow[],
  policy: ImportDuplicatePolicy,
): Promise<void> {
  const codeValues = Array.from(
    new Set(
      works
        .map(manualCodeOf)
        .filter((code): code is string => code != null)
        .map((code) => code.toLowerCase()),
    ),
  );
  const dupKeyValues = Array.from(
    new Set(works.filter((work) => work.dupKey != null).map((work) => work.dupKey as string)),
  );
  const usedCodes = new Set<string>();
  const existingDupKeys = new Set<string>();
  const parts: Prisma.Sql[] = [];
  if (codeValues.length > 0) {
    parts.push(
      Prisma.sql`SELECT 'code' AS kind, lower("code") AS value FROM "products" WHERE lower("code") IN (${Prisma.join(codeValues)})`,
    );
  }
  if (dupKeyValues.length > 0) {
    parts.push(
      Prisma.sql`SELECT 'dup' AS kind, "dup_key" AS value FROM "products" WHERE "dup_key" IN (${Prisma.join(dupKeyValues)})`,
    );
  }
  if (parts.length > 0) {
    const existing = await db.$queryRaw<Array<{ kind: string; value: string }>>(
      Prisma.sql`${Prisma.join(parts, ' UNION ALL ')}`,
    );
    for (const row of existing) {
      if (row.kind === 'code') usedCodes.add(row.value.toLowerCase());
      else existingDupKeys.add(row.value);
    }
  }

  for (const work of works) {
    const manual = manualCodeOf(work);
    if (manual != null && usedCodes.has(manual.toLowerCase())) {
      addImportIssue(work.issues, IMPORT_ISSUE_SEVERITY.ERROR, PRODUCT_FIELD_LABELS.code, ERR.PRODUCT.CODE_EXISTS, `编码"${manual}"已存在`);
    }

    if (work.dupKey != null && existingDupKeys.has(work.dupKey)) {
      addImportIssue(
        work.issues,
        policy === IMPORT_DUPLICATE_POLICY.SKIP ? IMPORT_ISSUE_SEVERITY.WARNING : IMPORT_ISSUE_SEVERITY.ERROR,
        PRODUCT_FIELD_LABELS.name,
        ERR.PRODUCT.NAME_DUPLICATED,
        policy === IMPORT_DUPLICATE_POLICY.SKIP
          ? '已存在同名同规格商品，将跳过该行'
          : '已存在同名同规格商品，请修改规格/品牌，或改用跳过策略',
      );
      work.duplicate = true;
      work.duplicateKind = 'name';
      work.duplicateKey = work.dupKey;
    }
  }
}

export function applyFileDuplicates(
  works: readonly WorkRow[],
  policy: ImportDuplicatePolicy,
): void {
  const fileDups = detectFileDuplicates(
    works.map((work) => ({
      row: work.row,
      nameKey: fileDupKeyOf(work.data.name, work.data.spec, work.data.brandName),
      codeKey: manualCodeOf(work)?.toLowerCase() ?? null,
      eligible: !importRowHasError(work.issues) && !importRowHasWarning(work.issues),
    })),
  );

  for (const group of fileDups.nameGroups) {
    group.forEach((index, position) => {
      if (policy === IMPORT_DUPLICATE_POLICY.SKIP && position === 0) return;
      const work = works[index];
      const others = group
        .filter((other) => other !== index)
        .map((other) => works[other].row)
        .sort((a, b) => a - b);
      work.duplicate = true;
      work.duplicateKind = 'name';
      work.duplicateKey = work.dupKey ?? undefined;
      addImportIssue(
        work.issues,
        policy === IMPORT_DUPLICATE_POLICY.SKIP ? IMPORT_ISSUE_SEVERITY.WARNING : IMPORT_ISSUE_SEVERITY.ERROR,
        PRODUCT_FIELD_LABELS.name,
        ERR.PRODUCT.IMPORT_DUP_IN_FILE,
        `与文件内第 ${others.join('、')} 行重名（同名同规格同品牌）${
          policy === IMPORT_DUPLICATE_POLICY.SKIP ? '，将跳过' : '，请合并或修正'
        }`,
      );
    });
  }

  for (const [index, prevRow] of fileDups.codeRows) {
    const work = works[index];
    work.duplicate = true;
    work.duplicateKind = 'code';
    work.duplicateKey = manualCodeOf(work)?.toLowerCase();
    addImportIssue(
      work.issues,
      policy === IMPORT_DUPLICATE_POLICY.SKIP ? IMPORT_ISSUE_SEVERITY.WARNING : IMPORT_ISSUE_SEVERITY.ERROR,
      PRODUCT_FIELD_LABELS.code,
      ERR.PRODUCT.CODE_EXISTS,
      `与文件内第 ${prevRow} 行编码重复${policy === IMPORT_DUPLICATE_POLICY.SKIP ? '，将跳过' : ''}`,
    );
  }
}
