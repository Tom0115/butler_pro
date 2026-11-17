import { Prisma } from '../../../generated/prisma-client/client.js';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { compactKey } from '../../../common/utils/search-text.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';

const UNMATCHED_POSITION = 2147483647;

const UNMATCHED_POSITION_SQL = Prisma.raw(`CAST(${UNMATCHED_POSITION} AS int)`);
const ZERO_SQL = Prisma.raw('CAST(0 AS int)');

export function relevanceOrderSql(
  q: string,
  words: string[],
  exact?: { phrase: string; compact: string; codePrefixPattern: string },
): Prisma.Sql {
  const nameNorm = normalizeForDup(q);
  const nameNormPrefix = `${escapeLikePattern(nameNorm)}%`;
  const specNorm = compactKey(q);
  const specNormPrefix = `${escapeLikePattern(specNorm)}%`;
  const specExact = specNorm ? Prisma.sql`WHEN spec_norm = ${specNorm} THEN 0` : Prisma.empty;
  const specPrefix = specNorm ? Prisma.sql`WHEN spec_norm LIKE ${specNormPrefix} THEN 1` : Prisma.empty;

  const txt = Prisma.sql`lower(name || ' ' || coalesce(spec, ''))`;
  const first = words[0];
  const position = first
    ? Prisma.sql`COALESCE(NULLIF(position(${first} in ${txt}), 0), ${UNMATCHED_POSITION_SQL})`
    : Prisma.sql`${UNMATCHED_POSITION_SQL}`;
  const hits = words.length
    ? Prisma.sql`(${Prisma.join(
        words.map(
          (w) =>
            Prisma.sql`(length(${txt}) - length(replace(${txt}, ${w}, ''))) / ${Prisma.raw(
              String([...w].length),
            )}`,
        ),
        ' + ',
      )})`
    : Prisma.sql`${ZERO_SQL}`;

  let tier: Prisma.Sql | null = null;
  if (exact) {
    let t: Prisma.Sql = Prisma.raw('CAST(4 AS int)');
    if (exact.compact) {
      t = Prisma.sql`CASE WHEN search_text LIKE ${`%${escapeLikePattern(exact.compact)}%`} THEN 3 ELSE ${t} END`;
    }
    if (exact.phrase) {
      t = Prisma.sql`CASE WHEN search_text LIKE ${`%${escapeLikePattern(exact.phrase)}%`} THEN 2 ELSE ${t} END`;
    }
    t = Prisma.sql`CASE WHEN lower(code) LIKE ${exact.codePrefixPattern} THEN 1 ELSE ${t} END`;
    t = Prisma.sql`CASE WHEN lower(code) = ${exact.phrase} THEN 0 ELSE ${t} END`;
    tier = t;
  }
  const head = tier ? Prisma.sql`${tier}, ` : Prisma.empty;
  return Prisma.sql`
    ${head}CASE WHEN name_norm = ${nameNorm} THEN 0 ${specExact}
         WHEN name_norm LIKE ${nameNormPrefix} ESCAPE '\\' THEN 1
         ${specPrefix} ELSE 2 END,
    ${position},
    ${hits} DESC,
    name ASC, id ASC
  `;
}
