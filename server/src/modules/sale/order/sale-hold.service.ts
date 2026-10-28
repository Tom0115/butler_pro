import { Injectable } from '@nestjs/common';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  type SaleHoldSaveDto,
} from '@butler/api-contracts';
import { add, dec, lineAmount, moneyText, sub, taxOf } from '../../../common/utils/money.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';

/**
 * 挂单（2026-10-16）：未提交开单现场的共享暂存——购物车不是单据（无单号、不占库存、
 * 不记应收），独立于 sales_orders 两态模型。共享池 sale.pos 全员可见（老板挂、员工取），
 * 上限 20 张应用层拒挂防僵尸堆积；删除留操作日志。取回提交的并发闸门在开单事务内
 * （先删挂单命中 0 = 已被处理），见 SaleService.create。payload 为快照 JSON，商品
 * 后续改名/改价不影响挂单，提交时按提交时刻库存与规则重验。
 */

const HOLD_LIMIT = 20;

// 应收快照（列表展示口径，与销售同规则）：Σ行(round2(qty×unitPrice) + 行税额) − 优惠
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

  // 挂单/重挂：id 缺省新建（受上限约束），传 id 更新原槽（取回后重挂）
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
    return { id: Number(row.id) };
  }

  // 客户名反查（快照 customerId → 名称；null = 散客）：共享池卡片展示用
  private async customerNamesOf(customerIds: Array<number | null>): Promise<Map<number, string>> {
    const ids = [...new Set(customerIds.filter((v): v is number => v != null))];
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.customer.findMany({
      where: { id: { in: ids.map((v) => BigInt(v)) } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((r) => [Number(r.id), r.name]));
  }

  // 共享池列表（倒序）：全量快照行（抽屉卡片展示逐行明细，免二次请求）
  async list() {
    const rows = await this.prisma.saleHold.findMany({
      orderBy: { updatedAt: 'desc' },
      include: { creator: { select: { name: true } } },
    });
    const payloads = rows.map((r) => ({ row: r, payload: parsePayload(r.payload) }));
    const names = await this.customerNamesOf(payloads.map((p) => p.payload.customerId));
    return {
      list: payloads.map(({ row, payload }) => ({
        id: Number(row.id),
        name: row.name,
        itemCount: row.itemCount,
        amountText: row.amountText,
        customerName: payload.customerId != null ? names.get(payload.customerId) ?? '散客' : '散客',
        creatorName: row.creator.name,
        createdAt: formatDateTime(row.createdAt),
        customerId: payload.customerId,
        saleDate: payload.saleDate,
        remark: payload.remark,
        discountAmount: payload.discountAmount,
        settlement: payload.settlement,
        items: payload.items,
      })),
    };
  }

  /** 取单 = 原子消费：删除并返回快照（2026-10-16 定稿取单即消费，badge 立减）；
   *  并发取单先到先得（deleteMany 命中 0 = 已被取走，报 HOLD_GONE） */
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
    if (payload.customerId != null) {
      const c = await this.prisma.customer.findUnique({
        where: { id: BigInt(payload.customerId) },
        select: { name: true },
      });
      customerName = c?.name ?? '散客';
    }
    return {
      id: Number(r.id),
      name: r.name,
      amountText: r.amountText,
      customerName,
      creatorName: r.creator.name,
      createdAt: formatDateTime(r.createdAt),
      ...payload,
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
