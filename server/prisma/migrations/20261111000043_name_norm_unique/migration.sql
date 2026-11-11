-- MD-1：档案名称「归一后唯一」以 DB 为唯一事实来源。
-- 与 packages/api-contracts/src/core/text-field.ts 的 toCompareKey 对齐：
--   剥不可见（控制符/零宽族，保留 ZWJ/ZWNJ）→ NFC → 全角 FF01-FF5E/全角空格 折半角
--   → 空白折叠为单空格 → trim → lower。
-- 用表达式唯一索引，所有写入路径（service/脚本/seed/旁路 prisma）都受同一约束，无应用侧维护成本。
CREATE OR REPLACE FUNCTION butler_name_norm(raw text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT lower(
    btrim(
      regexp_replace(
        translate(
          normalize(
            translate(
              raw,
              (SELECT string_agg(chr(i), '' ORDER BY i) FROM generate_series(1, 31) i)
                || (SELECT string_agg(chr(i), '' ORDER BY i) FROM generate_series(127, 159) i)
                || chr(8203) || chr(8206) || chr(8207)
                || (SELECT string_agg(chr(i), '' ORDER BY i) FROM generate_series(8234, 8238) i)
                || chr(8288) || chr(65279),
              ''
            ),
            NFC
          ),
          (SELECT string_agg(chr(i), '' ORDER BY i) FROM generate_series(65281, 65374) i) || chr(12288),
          (SELECT string_agg(chr(i - 65248), '' ORDER BY i) FROM generate_series(65281, 65374) i) || ' '
        ),
        '\s+', ' ', 'g'
      ),
      ' '
    )
  );
$$;

CREATE UNIQUE INDEX "brands_name_norm_key" ON "brands" (butler_name_norm("name"));
CREATE UNIQUE INDEX "units_name_norm_key" ON "units" (butler_name_norm("name"));
CREATE UNIQUE INDEX "customers_name_norm_key" ON "customers" (butler_name_norm("name"));
