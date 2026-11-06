import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  ProductListQuerySchema,
  ProductIdSchema,
  ProductCreateSchema,
  ProductUpdateSchema,
  ProductUpdatePriceSchema,
  ProductDeleteSchema,
  ProductBatchCategorySchema,
  ProductBatchIdsSchema,
  ProductBatchStatusSchema,
  ProductImportSchema,
  type ProductBatchCategoryDto,
  type ProductBatchCategoryResult,
  type ProductBatchDeleteResult,
  type ProductBatchIdsDto,
  type ProductBatchStatusDto,
  type ProductBatchStatusResult,
  type ProductCreateDto,
  type ProductDeleteDto,
  type ProductDto,
  type ProductIdDto,
  type ProductImportDto,
  type ProductImportResult,
  type ProductListQuery,
  type ProductPriceHistoryResult,
  type ProductUpdateDto,
  type ProductUpdatePriceDto,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { Idempotent } from '../../common/idempotency/idempotency.decorator.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { ProductService } from './item/product.service.js';
import { ProductQueryService } from './item/product-query.service.js';
import { ProductBatchService } from './item/product-batch.service.js';
import { ProductImportService } from './item/product-import.service.js';
import { MasterDataUnitService } from './master-data/master-data-unit.service.js';

// 商品管理端点（契约见 api-contracts/product.ts）：查看/搜索/建档/编辑/删除全部登录即可用（2026-11-02 起无权限码）；删除保护与防重拦截在 service 层；批量操作走 ProductBatchService，品牌端点在 master-data.controller.ts，单位选项走 MasterDataUnitService，Excel 导入走 ProductImportService，读端点走 ProductQueryService。
@Controller('product')
export class ProductController {
  constructor(
    private readonly query: ProductQueryService,
    private readonly product: ProductService,
    private readonly batch: ProductBatchService,
    private readonly productImport: ProductImportService,
    private readonly unit: MasterDataUnitService,
  ) {}

  @Post('list')
  list(
    @Body(new ZodValidationPipe(ProductListQuerySchema)) query: ProductListQuery,
  ): Promise<{ list: ProductDto[]; total: number }> {
    return this.query.list(query);
  }

  @Post('detail')
  detail(@Body(new ZodValidationPipe(ProductIdSchema)) dto: ProductIdDto): Promise<ProductDto> {
    return this.query.detail(dto.id);
  }

  // 幂等保护（2026-11-03 补）：建档会写商品行 + 期初库存流水 + 价格历史，「响应丢失后重试」只靠 dup_key 挡得住同名同规格的重建，
  // 挡不住「用户改了名字再点一次」；客户端每次提交意图生成一个 X-Idempotency-Key、重试沿用 → 重复请求原样回放首次响应。
  @Post('create')
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(ProductCreateSchema)) dto: ProductCreateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductDto> {
    return this.product.create(dto, operator, req.ip ?? '');
  }

  // 幂等保护（2026-11-03 补，与 create 同口径）：编辑的写是全量快照 + 版本自增，响应丢失后重试会撞上一版自己写出的
  // version（PRODUCT_VERSION_CONFLICT「已被他人修改」）——用户明明只改了一次，却找不到出口；带键则原样回放首次响应，
  // 令牌也随响应回填。客户端的键按商品 id 分 scope（不同商品的意图不能复用，否则内容必变、必被拒）
  @Post('update')
  @Idempotent()
  update(
    @Body(new ZodValidationPipe(ProductUpdateSchema)) dto: ProductUpdateDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductDto> {
    return this.product.update(dto, operator, req.ip ?? '');
  }

  // 幂等保护（2026-11-04 商品域审查 F6）：删除本身没有双写风险，缺键的代价是**语义真相**——
  // 45s 超时/响应丢失后重试会拿到 NOT_FOUND「商品不存在或已被删除」，用户分不清「我上次其实删成功了」
  // 还是「被别人删了」；带键则原样回放首次的 {success:true}。契约不改（无键仍放行），
  // 客户端每次提交意图给一个 X-Idempotency-Key、重试沿用即可（与 create/update 同口径）
  @Post('delete')
  @Idempotent()
  delete(
    @Body(new ZodValidationPipe(ProductDeleteSchema)) dto: ProductDeleteDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<{ success: true }> {
    return this.product.delete(dto, operator, req.ip ?? '');
  }

  @Post('batch-category')
  @Idempotent()
  batchCategory(
    @Body(new ZodValidationPipe(ProductBatchCategorySchema)) dto: ProductBatchCategoryDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductBatchCategoryResult> {
    return this.batch.batchCategory(dto, operator, req.ip ?? '');
  }

  @Post('batch-status')
  @Idempotent()
  batchStatus(
    @Body(new ZodValidationPipe(ProductBatchStatusSchema)) dto: ProductBatchStatusDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductBatchStatusResult> {
    return this.batch.batchStatus(dto, operator, req.ip ?? '');
  }

  // 幂等与单删同口径（2026-11-04 商品域审查 F6）：批量删除可能删几十行且结果不可逆，
  // 超时后重试若没有键，会得到「删 0 个、跳过若干」这种既不是成功也不是失败的回答
  @Post('batch-delete')
  @Idempotent()
  batchDelete(
    @Body(new ZodValidationPipe(ProductBatchIdsSchema)) dto: ProductBatchIdsDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductBatchDeleteResult> {
    return this.batch.batchDelete(dto, operator, req.ip ?? '');
  }

  // 单品快速改价（列表行内）：售价/进货价的下界由契约 moneySchema 守（≥0），服务端只做价格历史与 CAS

  @Post('update-price')
  @Idempotent()
  updatePrice(
    @Body(new ZodValidationPipe(ProductUpdatePriceSchema)) dto: ProductUpdatePriceDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductDto> {
    return this.product.updatePrice(dto, operator, req.ip ?? '');
  }

  // 价格变动历史（详情抽屉时间线）

  @Post('price-history')
  priceHistory(
    @Body(new ZodValidationPipe(ProductIdSchema)) dto: ProductIdDto,
  ): Promise<ProductPriceHistoryResult> {
    return this.query.priceHistory(dto.id);
  }

  // 近 30 天成交统计（成交偏差分析）：售价口径统计，非成本

  @Post('sale-avg')
  saleAvg(@Body(new ZodValidationPipe(ProductIdSchema)) dto: ProductIdDto) {
    return this.query.saleAvg(dto.id);
  }

  @Post('unit/options')
  unitOptions() {
    return this.unit.options();
  }

  // 批量导入也声明幂等（2026-11-03 补）：行是逐条事务、已导入的行不会被重建成重复档案，但「响应丢失后用同一个键重试」
  // 会把整批再跑一遍、结果表显示一堆「编码已存在」，用户会以为导入失败而反复重试；带键则回放首次的结果表
  @Post('import')
  @Idempotent()
  import(
    @Body(new ZodValidationPipe(ProductImportSchema)) dto: ProductImportDto,
    @CurrentUser() operator: JwtUserPayload,
    @Req() req: Request,
  ): Promise<ProductImportResult> {
    return this.productImport.import(dto.rows, operator, req.ip ?? '');
  }
}
