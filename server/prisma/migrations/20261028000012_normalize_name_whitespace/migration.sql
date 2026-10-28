-- [#手写 backfill] 名称内部空白归一：连续空白折叠为单个半角空格（与 contracts 的
-- nameField / nameMatchKey 同口径）。纯数据回填，schema 无变更；空库上 no-op。
--
-- 只覆盖「有唯一约束、会因空白变体静默分裂」的档案表：brands / units / customers / categories。
-- 商品名、用户名等无唯一约束的字段不做回填（新写入已由 nameField 归一；商品名派生 search_text，
-- 回填旧值需连带重建检索快照，属独立改造，不混入本迁移）。
--
-- 红线（migrations.md 五 / 六）：迁移不包事务，所以先在同一文件顶部用 DO 块做「归一为空 /
-- 归一后重名」预检，命中即 RAISE 中止，避免半成品；预检通过后才执行 UPDATE。表达式三处必须一致。
--
-- 归一表达式（逐字与 packages/api-contracts/src/core/text-field.ts 的 normalizeNameText 同口径）：
--   1) 删除控制符与零宽族（C0/C1 换行制表、U+200B-200F、U+202A-202E、U+2060、U+FEFF）
--   2) 全角空格 U+3000 与不换行空格 U+00A0 → 半角空格
--   3) 连续半角空格折叠为一个
--   4) trim 两端

DO $$
DECLARE
  bad text;
BEGIN
  -- 预检 A：归一会变空的名称（全是空白/不可见字符），不能静默写成空名
  SELECT string_agg(t || '#' || id::text, ', ') INTO bad FROM (
    SELECT 'brands' AS t, id, btrim(regexp_replace(translate(translate(name,
        chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
        chr(160)||chr(12288), '  '), ' +', ' ', 'g')) AS n
    FROM brands
    UNION ALL
    SELECT 'units', id, btrim(regexp_replace(translate(translate(name,
        chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
        chr(160)||chr(12288), '  '), ' +', ' ', 'g'))
    FROM units
    UNION ALL
    SELECT 'customers', id, btrim(regexp_replace(translate(translate(name,
        chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
        chr(160)||chr(12288), '  '), ' +', ' ', 'g'))
    FROM customers
    UNION ALL
    SELECT 'categories', id, btrim(regexp_replace(translate(translate(name,
        chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
        chr(160)||chr(12288), '  '), ' +', ' ', 'g'))
    FROM categories
  ) s
  WHERE n = '';

  IF bad IS NOT NULL THEN
    RAISE EXCEPTION '名称空白归一后出现空名称，请先人工处理：%', bad;
  END IF;

  -- 预检 B：归一后（忽略大小写）会撞唯一键的重名——命中则整体中止，先人工合并
  SELECT string_agg(t || ':' || k || '（' || c || ' 行）', ', ') INTO bad FROM (
    SELECT 'brands' AS t, lower(n) AS k, count(*) AS c
    FROM (SELECT btrim(regexp_replace(translate(translate(name,
        chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
        chr(160)||chr(12288), '  '), ' +', ' ', 'g')) AS n FROM brands) s
    GROUP BY 2 HAVING count(*) > 1
    UNION ALL
    SELECT 'units', lower(n), count(*)
    FROM (SELECT btrim(regexp_replace(translate(translate(name,
        chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
        chr(160)||chr(12288), '  '), ' +', ' ', 'g')) AS n FROM units) s
    GROUP BY 2 HAVING count(*) > 1
    UNION ALL
    SELECT 'customers', lower(n), count(*)
    FROM (SELECT btrim(regexp_replace(translate(translate(name,
        chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
        chr(160)||chr(12288), '  '), ' +', ' ', 'g')) AS n FROM customers) s
    GROUP BY 2 HAVING count(*) > 1
    UNION ALL
    SELECT 'categories', lower(n) || '@' || coalesce(parent_id::text, 'root'), count(*)
    FROM (SELECT parent_id, btrim(regexp_replace(translate(translate(name,
        chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
        chr(160)||chr(12288), '  '), ' +', ' ', 'g')) AS n FROM categories) s
    GROUP BY 2 HAVING count(*) > 1
  ) d;

  IF bad IS NOT NULL THEN
    RAISE EXCEPTION '名称空白归一后将产生重名，请先人工合并：%', bad;
  END IF;
END $$;

UPDATE brands SET name = btrim(regexp_replace(translate(translate(name,
    chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
    chr(160)||chr(12288), '  '), ' +', ' ', 'g')), updated_at = now()
WHERE name <> btrim(regexp_replace(translate(translate(name,
    chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
    chr(160)||chr(12288), '  '), ' +', ' ', 'g'));

UPDATE units SET name = btrim(regexp_replace(translate(translate(name,
    chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
    chr(160)||chr(12288), '  '), ' +', ' ', 'g')), updated_at = now()
WHERE name <> btrim(regexp_replace(translate(translate(name,
    chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
    chr(160)||chr(12288), '  '), ' +', ' ', 'g'));

UPDATE customers SET name = btrim(regexp_replace(translate(translate(name,
    chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
    chr(160)||chr(12288), '  '), ' +', ' ', 'g')), updated_at = now()
WHERE name <> btrim(regexp_replace(translate(translate(name,
    chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
    chr(160)||chr(12288), '  '), ' +', ' ', 'g'));

UPDATE categories SET name = btrim(regexp_replace(translate(translate(name,
    chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
    chr(160)||chr(12288), '  '), ' +', ' ', 'g')), updated_at = now()
WHERE name <> btrim(regexp_replace(translate(translate(name,
    chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(8203)||chr(8204)||chr(8205)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''),
    chr(160)||chr(12288), '  '), ' +', ' ', 'g'));
