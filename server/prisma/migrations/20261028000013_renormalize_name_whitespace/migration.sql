-- [#手写 backfill] 名称归一「二次」回填：把存量名称按【当前】normalizeNameText 口径重跑一遍。
--
-- 背景：20261028000012_normalize_name_whitespace 是这套归一的旧版实现——制表/换行直接删除、
-- 并把 ZWJ/ZWNJ 一并删除；而修正后的 packages/api-contracts/src/core/text-field.ts 的
-- normalizeNameText 改为「制表/换行→空格」并「保留 ZWJ/ZWNJ」。已应用迁移不可回改
-- （migrations.md 六·1），故用本迁移把存量按新口径对齐。
--
-- 覆盖范围与 12 一致：只回填「有唯一约束、会因空白变体静默分裂」的档案表
-- brands / units / customers / categories。商品名（无唯一约束、且派生 search_text）不在其列。
-- 纯数据回填，schema 无变更；空库上 no-op（预检与 UPDATE 都带谓词）。
--
-- ⚠️ 不可逆说明：旧迁移已把存量里的制表/换行删掉、把 ZWJ/ZWNJ 删掉，本迁移只能对「现存值」
-- 重跑新口径，无法还原被删掉的字符（例如已从「正<TAB>泰」并成「正泰」的，不会再变回「正 泰」）。
-- 本迁移的确定性收益：清掉残留 C0/C1 控制符、把 JS \s 族残留空白统一折叠、并保证回填后与
-- 新建/比对完全同口径（不再二次分裂）。若历史确有被误并的记录，需另做人工订正。
--
-- 归一表达式（逐字对应 text-field.ts 的 normalizeNameText，全迁移只写一次，预检 A/B 与 UPDATE 共用 expr）：
--   1) \s 族（制表9-13、NBSP U+00A0、U+1680、U+2000-200A、U+2028/2029、U+202F、U+205F、U+3000）→ 半角空格
--   2) 删除不可见字符：C0(chr1-8,14-31) / C1(chr127-159)、U+200B、U+200E/F、U+202A-E、U+2060、U+FEFF；
--      ★保留 ZWJ(U+200D=chr8205) / ZWNJ(U+200C=chr8204)
--   3) 连续半角空格折叠为一个   4) btrim 两端
--
-- 红线（migrations.md 五/六）：迁移不包事务——先把所有预检跑完（失败即 RAISE，此时尚未写库），
-- 预检全过才执行 UPDATE。
DO $$
DECLARE
  -- 归一表达式唯一真源（预检 A / 预检 B / UPDATE 三处共用同一变量，不再手抄三份）
  expr constant text := $expr$btrim(regexp_replace(translate(translate(name, chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(160)||chr(5760)||chr(8192)||chr(8193)||chr(8194)||chr(8195)||chr(8196)||chr(8197)||chr(8198)||chr(8199)||chr(8200)||chr(8201)||chr(8202)||chr(8232)||chr(8233)||chr(8239)||chr(8287)||chr(12288), repeat(' ', 40)), chr(1)||chr(2)||chr(3)||chr(4)||chr(5)||chr(6)||chr(7)||chr(8)||chr(14)||chr(15)||chr(16)||chr(17)||chr(18)||chr(19)||chr(20)||chr(21)||chr(22)||chr(23)||chr(24)||chr(25)||chr(26)||chr(27)||chr(28)||chr(29)||chr(30)||chr(31)||chr(127)||chr(128)||chr(129)||chr(130)||chr(131)||chr(132)||chr(133)||chr(134)||chr(135)||chr(136)||chr(137)||chr(138)||chr(139)||chr(140)||chr(141)||chr(142)||chr(143)||chr(144)||chr(145)||chr(146)||chr(147)||chr(148)||chr(149)||chr(150)||chr(151)||chr(152)||chr(153)||chr(154)||chr(155)||chr(156)||chr(157)||chr(158)||chr(159)||chr(8203)||chr(8206)||chr(8207)||chr(8234)||chr(8235)||chr(8236)||chr(8237)||chr(8238)||chr(8288)||chr(65279), ''), ' +', ' ', 'g'))$expr$;
  t text;
  bad text;
  keyexpr text;
BEGIN
  -- 预检 A：归一后变空（全是空白/不可见字符）——不能静默写成空名
  -- 预检 B：归一后（忽略大小写 / 分类含同父级）撞唯一键的重名——命中则整体中止，先人工合并
  FOREACH t IN ARRAY ARRAY['brands', 'units', 'customers', 'categories'] LOOP
    bad := NULL;
    EXECUTE format($f$SELECT string_agg(id::text, ', ') FROM %I WHERE length(%s) = 0$f$, t, expr) INTO bad;
    IF bad IS NOT NULL THEN
      RAISE EXCEPTION '名称归一后出现空名称（表 %，id：%），请先人工处理', t, bad;
    END IF;

    IF t = 'categories' THEN
      -- 分类唯一性是「同父级下唯一 + 根级唯一」，故 key 带上 parent_id（NULL 归为一组）
      keyexpr := 'lower(' || expr || ') || ''@'' || coalesce(parent_id::text, ''root'')';
    ELSE
      keyexpr := 'lower(' || expr || ')';
    END IF;
    bad := NULL;
    EXECUTE format(
      $f$SELECT string_agg(k || '（' || c || ' 行）', ', ') FROM (SELECT %s AS k, count(*) AS c FROM %I GROUP BY 1 HAVING count(*) > 1) d$f$,
      keyexpr, t) INTO bad;
    IF bad IS NOT NULL THEN
      RAISE EXCEPTION '名称归一后将产生重名（表 %）：%，请先人工合并', t, bad;
    END IF;
  END LOOP;

  -- 预检全过，执行回填。WHERE name <> expr 保证幂等：空库/已归一行为 no-op，不刷 updated_at
  FOREACH t IN ARRAY ARRAY['brands', 'units', 'customers', 'categories'] LOOP
    EXECUTE format('UPDATE %I SET name = %s, updated_at = now() WHERE name <> %s', t, expr, expr);
  END LOOP;
END $$;
