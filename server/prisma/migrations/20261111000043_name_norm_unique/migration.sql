-- MD-1：档案名称「归一后唯一」以 DB 为唯一事实来源。
-- 注意（2026-11-12）：本迁移建的 butler_name_norm 表达式索引已被 20261111000045（DROP 函数/索引）+ 000046（name_norm 列）取代；
--   现行 name_norm 列由应用 normalizeForDup（剥不可见 + 全角换半角 + 删掉全部空白 + 小写）填充，不再"空白折叠为单空格"。
--   下方 SQL 仅存历史，注释更新不改语义（旧版曾声称"与 toCompareKey 对齐"）。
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
