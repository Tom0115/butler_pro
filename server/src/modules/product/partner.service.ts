import { Injectable } from '@nestjs/common';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  CustomerDto,
  CustomerListQuery,
  CustomerSaveDto,
  SupplierDto,
  SupplierListQuery,
  SupplierSaveDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { formatDateTime } from '../../common/utils/date.js';
import { moneyText, type DecInput } from '../../common/utils/money.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 供应商 / 客户 CRUD（REQUIREMENTS 5.7）。
 * 名称唯一由 DB unique + guardDb 兜底（规则 B7）；期初应付/应收随建档录入。
 * 当前余额不落表（M5 由流水推导）；无 status；删除引用保护见各方法注释。
 */

@Injectable()
export class PartnerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  // ---------------- 供应商 ----------------

  async supplierList(query: SupplierListQuery) {
    const where = query.keyword
      ? {
          OR: [
            { name: { contains: query.keyword } },
            { contact: { contains: query.keyword } },
            { phone: { contains: query.keyword } },
          ],
        }
      : undefined;
    const [rows, total] = await Promise.all([
      this.prisma.supplier.findMany({
        where,
        orderBy: { id: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.supplier.count({ where }),
    ]);
    return { list: rows.map((r) => this.toSupplierDto(r)), total };
  }

  async supplierDetail(id: number): Promise<SupplierDto> {
    const row = await this.prisma.supplier.findUnique({ where: { id: BigInt(id) } });
    if (!row) {
      throw new BizException(ERR.PARTNER.SUPPLIER_NOT_FOUND, '供应商不存在或已被删除');
    }
    return this.toSupplierDto(row);
  }

  async supplierCreate(dto: SupplierSaveDto, operator: JwtUserPayload, ip: string): Promise<SupplierDto> {
    const row = await guardDb(
      () =>
        this.prisma.supplier.create({
          data: {
            name: dto.name,
            contact: dto.contact,
            phone: dto.phone,
            address: dto.address,
            email: dto.email,
            wechat: dto.wechat,
            openingBalance: moneyText(dto.openingBalance),
            remark: dto.remark,
          },
        }),
      { unique: { code: ERR.PARTNER.SUPPLIER_IN_USE, message: '供应商名称已存在' } },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.SUPPLIER_CREATE,
      targetId: row.id,
      targetDesc: `供应商 ${row.name}`,
      ip,
    });
    return this.toSupplierDto(row);
  }

  async supplierUpdate(id: number, dto: SupplierSaveDto, operator: JwtUserPayload, ip: string): Promise<SupplierDto> {
    const before = await this.prisma.supplier.findUnique({ where: { id: BigInt(id) } });
    const row = await guardDb(
      () =>
        this.prisma.supplier.update({
          where: { id: BigInt(id) },
          data: {
            name: dto.name,
            contact: dto.contact,
            phone: dto.phone,
            address: dto.address,
            email: dto.email,
            wechat: dto.wechat,
            openingBalance: moneyText(dto.openingBalance),
            remark: dto.remark,
          },
        }),
      {
        unique: { code: ERR.PARTNER.SUPPLIER_IN_USE, message: '供应商名称已存在' },
        notFound: { code: ERR.PARTNER.SUPPLIER_NOT_FOUND, message: '供应商不存在或已被删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.SUPPLIER_UPDATE,
      targetId: row.id,
      targetDesc: `供应商 ${row.name}`,
      detail: {
        before: {
          name: before?.name,
          contact: before?.contact,
          phone: before?.phone,
          openingBalance: before?.openingBalance.toString(),
        },
        after: {
          name: row.name,
          contact: row.contact,
          phone: row.phone,
          openingBalance: row.openingBalance.toString(),
        },
      },
      ip,
    });
    return this.toSupplierDto(row);
  }

  async supplierDelete(id: number, operator: JwtUserPayload, ip: string) {
    const row = await guardDb(
      () => this.prisma.supplier.delete({ where: { id: BigInt(id) } }),
      {
        notFound: { code: ERR.PARTNER.SUPPLIER_NOT_FOUND, message: '供应商不存在或已被删除' },
        // M3 起被采购单/入库单引用（FK Restrict）；默认供应商引用为 SetNull 不拦删
        fk: { code: ERR.PARTNER.SUPPLIER_IN_USE, message: '该供应商已被单据引用，无法删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.SUPPLIER_DELETE,
      targetId: row.id,
      targetDesc: `供应商 ${row.name}`,
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 客户 ----------------

  async customerList(query: CustomerListQuery) {
    const where = query.keyword
      ? {
          OR: [
            { name: { contains: query.keyword } },
            { contact: { contains: query.keyword } },
            { phone: { contains: query.keyword } },
          ],
        }
      : undefined;
    const [rows, total] = await Promise.all([
      this.prisma.customer.findMany({
        where,
        orderBy: { id: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.customer.count({ where }),
    ]);
    return { list: rows.map((r) => this.toCustomerDto(r)), total };
  }

  async customerDetail(id: number): Promise<CustomerDto> {
    const row = await this.prisma.customer.findUnique({ where: { id: BigInt(id) } });
    if (!row) {
      throw new BizException(ERR.PARTNER.CUSTOMER_NOT_FOUND, '客户不存在或已被删除');
    }
    return this.toCustomerDto(row);
  }

  async customerCreate(dto: CustomerSaveDto, operator: JwtUserPayload, ip: string): Promise<CustomerDto> {
    const row = await guardDb(
      () => this.prisma.customer.create({ data: this.toCustomerData(dto) }),
      { unique: { code: ERR.PARTNER.CUSTOMER_IN_USE, message: '客户名称已存在' } },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.CUSTOMER_CREATE,
      targetId: row.id,
      targetDesc: `客户 ${row.name}`,
      ip,
    });
    return this.toCustomerDto(row);
  }

  async customerUpdate(id: number, dto: CustomerSaveDto, operator: JwtUserPayload, ip: string): Promise<CustomerDto> {
    const before = await this.prisma.customer.findUnique({ where: { id: BigInt(id) } });
    const row = await guardDb(
      () => this.prisma.customer.update({ where: { id: BigInt(id) }, data: this.toCustomerData(dto) }),
      {
        unique: { code: ERR.PARTNER.CUSTOMER_IN_USE, message: '客户名称已存在' },
        notFound: { code: ERR.PARTNER.CUSTOMER_NOT_FOUND, message: '客户不存在或已被删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.CUSTOMER_UPDATE,
      targetId: row.id,
      targetDesc: `客户 ${row.name}`,
      detail: {
        before: {
          name: before?.name,
          contact: before?.contact,
          phone: before?.phone,
          openingBalance: before?.openingBalance.toString(),
        },
        after: {
          name: row.name,
          contact: row.contact,
          phone: row.phone,
          openingBalance: row.openingBalance.toString(),
        },
      },
      ip,
    });
    return this.toCustomerDto(row);
  }

  async customerDelete(id: number, operator: JwtUserPayload, ip: string) {
    const row = await guardDb(
      () => this.prisma.customer.delete({ where: { id: BigInt(id) } }),
      {
        notFound: { code: ERR.PARTNER.CUSTOMER_NOT_FOUND, message: '客户不存在或已被删除' },
        // M4 起被销售单/退换货单引用（FK Restrict）
        fk: { code: ERR.PARTNER.CUSTOMER_IN_USE, message: '该客户已被单据引用，无法删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.CUSTOMER_DELETE,
      targetId: row.id,
      targetDesc: `客户 ${row.name}`,
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 私有 ----------------

  private toSupplierDto(r: {
    id: bigint;
    name: string;
    contact: string | null;
    phone: string | null;
    address: string | null;
    email: string | null;
    wechat: string | null;
    openingBalance: DecInput;
    remark: string | null;
    createdAt: Date;
  }): SupplierDto {
    return {
      id: Number(r.id),
      name: r.name,
      contact: r.contact,
      phone: r.phone,
      address: r.address,
      email: r.email,
      wechat: r.wechat,
      openingBalance: moneyText(r.openingBalance as DecInput),
      remark: r.remark,
      createdAt: formatDateTime(r.createdAt),
    };
  }

  // create/update 共用同一份字段映射，防两处漏改不一致
  private toCustomerData(dto: CustomerSaveDto) {
    return {
      name: dto.name,
      contact: dto.contact,
      phone: dto.phone,
      address: dto.address,
      email: dto.email,
      wechat: dto.wechat,
      taxNo: dto.taxNo,
      bankName: dto.bankName,
      bankAccount: dto.bankAccount,
      openingBalance: moneyText(dto.openingBalance),
      remark: dto.remark,
    };
  }

  private toCustomerDto(r: {
    id: bigint;
    name: string;
    contact: string | null;
    phone: string | null;
    address: string | null;
    email: string | null;
    wechat: string | null;
    taxNo: string | null;
    bankName: string | null;
    bankAccount: string | null;
    openingBalance: DecInput;
    remark: string | null;
    createdAt: Date;
  }): CustomerDto {
    return {
      id: Number(r.id),
      name: r.name,
      contact: r.contact,
      phone: r.phone,
      address: r.address,
      email: r.email,
      wechat: r.wechat,
      taxNo: r.taxNo,
      bankName: r.bankName,
      bankAccount: r.bankAccount,
      openingBalance: moneyText(r.openingBalance as DecInput),
      remark: r.remark,
      createdAt: formatDateTime(r.createdAt),
    };
  }
}
