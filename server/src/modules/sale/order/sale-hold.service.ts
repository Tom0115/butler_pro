import { Injectable } from '@nestjs/common';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  type SaleHoldSaveDto,
} from '@butler/api-contracts';
import { add, dec, lineAmount, moneyText, sub, taxOf } from '../../../common/utils/money.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';

const HOLD_LIMIT = 20;

function amountTextOf(dto: SaleHoldSaveDto): string {
  let sum = dec('0');
  for (const i of dto.items) {
    const line = lineAmount(i.unitPrice, i.qty);
    sum = add(sum, add(line, taxOf(line, i.taxRate)));
  }
  return moneyText(sub(sum, dec(dto.discountAmount)));
}

interface HoldPayload {
  customerId: number | null;
  saleDate: string;
  remark: string | null;
  items: SaleHoldSaveDto['items'];
  discountAmount: string;
  settlement: 'cash' | 'credit';
}

function parsePayload(raw: string): HoldPayload {
  return JSON.parse(raw) as HoldPayload;
}

@Injectable()
export class SaleHoldService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async save(dto: SaleHoldSaveDto, operator: JwtUserPayload) {
    if (dto.id == null) {
      const count = await this.prisma.saleHold.count();
      if (count >= HOLD_LIMIT) {
        throw new BizException(
          ERR.VALIDATION.FAILED,
          `挂单已达上限 ${HOLD_LIMIT} 张，请先清理不需要的挂单`,
        );
      }
    } else {
      const exists = await this.prisma.saleHold.findUnique({
        where: { id: BigInt(dto.id) },
        select: { id: true },
      });
      if (!exists) throw new BizException(ERR.ORDER.HOLD_GONE, '挂单已被取回提交或已删除');
    }
    const amountText = amountTextOf(dto);
    const data = {
      name: dto.name,
      payload: JSON.stringify({
        customerId: dto.customerId,
        saleDate: dto.saleDate,
        remark: dto.remark,
        items: dto.items,
        discountAmount: dto.discountAmount,
        settlement: dto.settlement,
      }),
      itemCount: dto.items.length,
      amountText,
    };
    const row =
      dto.id != null
        ? await this.prisma.saleHold.update({ where: { id: BigInt(dto.id) }, data })
        : await this.prisma.saleHold.create({ data: { ...data, creatorId: BigInt(operator.sub) } });
    return { id: toWireId(row.id) };
  }

  private async customerNamesOf(customerIds: Array<number | null>): Promise<Map<bigint, string>> {
    const ids = [...new Set(customerIds.filter((v): v is number => v != null))];
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.customer.findMany({
      where: { id: { in: ids.map((v) => BigInt(v)) } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  async list() {
    const rows = await this.prisma.saleHold.findMany({
      orderBy: { updatedAt: 'desc' },
      include: { creator: { select: { name: true } } },
    });
    const payloads = rows.map((r) => ({ row: r, payload: parsePayload(r.payload) }));
    const names = await this.customerNamesOf(payloads.map((p) => p.payload.customerId));
    return {
      list: payloads.map(({ row, payload }) => {
        const customerId =
          payload.customerId != null && names.has(BigInt(payload.customerId)) ? payload.customerId : null;
        return {
          id: toWireId(row.id),
          name: row.name,
          itemCount: row.itemCount,
          amountText: row.amountText,
          customerName: customerId != null ? (names.get(BigInt(customerId)) ?? '散客') : '散客',
          creatorName: row.creator.name,
          createdAt: formatDateTime(row.createdAt),
          customerId,
          saleDate: payload.saleDate,
          remark: payload.remark,
          discountAmount: payload.discountAmount,
          settlement: payload.settlement,
          items: payload.items,
        };
      }),
    };
  }

  async take(id: number) {
    const r = await this.prisma.saleHold.findUnique({
      where: { id: BigInt(id) },
      include: { creator: { select: { name: true } } },
    });
    if (!r) throw new BizException(ERR.ORDER.HOLD_GONE, '挂单已被取单或已删除');
    const gone = await this.prisma.saleHold.deleteMany({ where: { id: BigInt(id) } });
    if (gone.count === 0) throw new BizException(ERR.ORDER.HOLD_GONE, '挂单已被取单或已删除');
    const payload = parsePayload(r.payload);
    let customerName = '散客';
    let customerId: number | null = null;
    if (payload.customerId != null) {
      const c = await this.prisma.customer.findUnique({
        where: { id: BigInt(payload.customerId) },
        select: { name: true },
      });
      if (c) {
        customerName = c.name;
        customerId = payload.customerId;
      }
    }
    return {
      id: toWireId(r.id),
      name: r.name,
      amountText: r.amountText,
      customerName,
      creatorName: r.creator.name,
      createdAt: formatDateTime(r.createdAt),
      ...payload,
      customerId,
    };
  }

  async remove(id: number, operator: JwtUserPayload, ip: string) {
    const r = await this.prisma.saleHold.deleteMany({ where: { id: BigInt(id) } });
    if (r.count === 0) throw new BizException(ERR.ORDER.HOLD_GONE, '挂单已被取回提交或已删除');
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALE_HOLD_DELETE,
      targetDesc: `删除挂单 #${id}`,
      detail: { id },
      ip,
    });
    return { success: true as const };
  }
}
