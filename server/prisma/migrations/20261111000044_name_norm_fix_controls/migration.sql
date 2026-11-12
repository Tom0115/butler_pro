-- 修正 butler_name_norm：先把换行/制表、Unicode 空白折成空格再折叠，避免控制符被当作"不可见删除"而把词粘死。
-- 注意（2026-11-12）：butler_name_norm 已在 000045 删除；现行 name_norm 列由 normalizeForDup 填充（删全部空白），本 SQL 仅存历史，旧"对齐 toCompareKey"表述作废。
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
              translate(
                translate(raw, chr(9) || chr(10) || chr(11) || chr(12) || chr(13), '     '),
                chr(160) || chr(5760)
                  || (SELECT string_agg(chr(i), '' ORDER BY i) FROM generate_series(8192, 8202) i)
                  || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288),
                repeat(' ', 18)
              ),
              (SELECT string_agg(chr(i), '' ORDER BY i) FROM generate_series(1, 8) i)
                || (SELECT string_agg(chr(i), '' ORDER BY i) FROM generate_series(14, 31) i)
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
