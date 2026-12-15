import {
  BRAND_STATUS,
  type BrandDeleteDto,
  type BrandDto,
  type BrandListQuery,
  type BrandListRow,
  type BrandSaveDto,
  type BrandStatus,
  type BrandUpdateDto,
} from '@butler/api-contracts';

const MOCK_LATENCY_MS = 150;

const records: BrandDto[] = [];
let seedSeq = 0;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatStamp(date: Date): string {
  return (
    `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ` +
    `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
  );
}

function nextId(): string {
  seedSeq += 1;
  return String(seedSeq);
}

function seed(name: string, remark: string | null, status: BrandStatus = BRAND_STATUS.ENABLED): void {
  records.push({
    id: nextId(),
    name,
    status,
    remark,
    createdAt: formatStamp(new Date(Date.now() - (seedSeq + 1) * 86_400_000)),
    version: 1,
  });
}

export function resetBrandMock(): void {
  records.length = 0;
  seedSeq = 0;
  seed('公牛', '插座与电工照明');
  seed('正泰电工', null);
  seed('德力西', '低压电器');
  seed('飞利浦', '照明', BRAND_STATUS.DISABLED);
  seed('欧普照明', null);
  seed('西门子', '开关面板');
  seed('施耐德', null);
  seed('ABB', null);
}

resetBrandMock();

export async function brandList(
  query: BrandListQuery,
): Promise<{ list: BrandListRow[]; total: number }> {
  await delay(MOCK_LATENCY_MS);
  const keyword = query.keyword?.trim().toLowerCase();
  const matched = records.filter((record) => {
    if (query.status && record.status !== query.status) return false;
    if (keyword && !record.name.toLowerCase().includes(keyword)) return false;
    return true;
  });
  const start = (query.page - 1) * query.pageSize;
  return {
    list: matched.slice(start, start + query.pageSize).map((record) => ({ ...record })),
    total: matched.length,
  };
}

export async function brandDetail(id: string): Promise<BrandDto> {
  await delay(MOCK_LATENCY_MS);
  const record = records.find((item) => item.id === id);
  if (!record) throw new Error('品牌不存在或已被删除');
  return { ...record };
}

export async function brandCreate(dto: BrandSaveDto): Promise<BrandDto> {
  await delay(MOCK_LATENCY_MS);
  const name = dto.name.trim();
  if (records.some((record) => record.name === name)) throw new Error('品牌名称已存在');
  const created: BrandDto = {
    id: nextId(),
    name,
    status: BRAND_STATUS.ENABLED,
    remark: dto.remark ?? null,
    createdAt: formatStamp(new Date()),
    version: 1,
  };
  records.push(created);
  return { ...created };
}

export async function brandUpdate(dto: BrandUpdateDto): Promise<BrandDto> {
  await delay(MOCK_LATENCY_MS);
  const record = records.find((item) => item.id === dto.id);
  if (!record) throw new Error('品牌不存在或已被删除');
  if (record.version !== dto.version) throw new Error('数据已被他人修改，请刷新后重试');
  if (dto.name !== undefined) {
    const name = dto.name.trim();
    if (name !== record.name && records.some((item) => item.name === name && item.id !== record.id)) {
      throw new Error('品牌名称已存在');
    }
    record.name = name;
  }
  if (dto.remark !== undefined) record.remark = dto.remark;
  if (dto.status !== undefined) record.status = dto.status;
  record.version += 1;
  return { ...record };
}

export async function brandDelete(dto: BrandDeleteDto): Promise<{ success: true }> {
  await delay(MOCK_LATENCY_MS);
  const index = records.findIndex((item) => item.id === dto.id);
  if (index < 0) throw new Error('品牌不存在或已被删除');
  const record = records[index] as BrandDto;
  if (record.version !== dto.version) throw new Error('数据已被他人修改，请刷新后重试');
  records.splice(index, 1);
  return { success: true };
}
