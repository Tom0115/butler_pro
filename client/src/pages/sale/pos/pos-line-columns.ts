import type { ProColumn, ProSuggest } from '@/components/ui/pro-table';
import { DEFAULT_TAX_PERCENT, MAX_DISCOUNT_PERCENT, MIN_DISCOUNT_PERCENT } from '@butler/api-contracts';
import { groupDigits } from '@/utils/format';
import { cmpMoney, lineAmountText, taxText } from '@/utils/money';
import { isEffectiveLine, normTax, type PosLine } from '../line/use-sale-lines';

// 低于进货价软警示（2026-09-24，warnBelow）：卖价 < 进货 = 亏本卖——清仓/人情/搭赠是合法
// 场景所以只红不拦（"请确认你是有意的"，与零值警示同哲学）；快照来自选品（无 cost 权限者
// 服务端给 null，数据驱动自动不判）；自定义行无商品快照天然不判
function belowPurchase(line: PosLine, priceField: 'listPrice' | 'unitPrice'): string | null {
  const { purchasePrice } = line;
  const price = line[priceField];
  if (purchasePrice == null || price == null || price === '') return null;
  return cmpMoney(price, purchasePrice) < 0 ? `低于进货价 ${purchasePrice}` : null;
}

export function posLineColumns(fns: {
  suggest: ProSuggest;
  priceSuggest: ProSuggest;
  taxRateSuggest: ProSuggest;
  onBaseChange: (line: PosLine) => void;
  onUnitPriceChange: (line: PosLine) => void;
}): ProColumn[] {
  return [
    {
      key: 'name',
      title: '商品名称',
      // 名称 = 规格基准的一半（2026-10-06 二次定稿：规格弹性占满、名称让位；本格承载
      // 搜索键入，95px 约 6 字关键词可视，嫌窄随手拖宽即存）
      width: 250,
      movable: false,
      placeholder: '输入编码/名称/规格/品牌',
      suggest: fns.suggest,
      // 绑定行的名称格降级为重搜入口（§7.3）：仍可激活搜索，输入是暂态——离开未选中即回填
      // 原商品名，换商品 = 选中候选整组重写。漏配此项时绑定行名称是自由文本格：手打文本与
      // productId 绑定身份脱钩（出库/库存/成本按旧商品，界面与打印却是手打字）
      lockedWhen: (row) => (row as PosLine).productId != null,
    },
    // 规格/单位：自定义行手输（空白即空白，无占位符）；绑定行由档案带出并锁定（3.2 字段锁定）
    {
      key: 'spec',
      title: '规格型号',
      // 弹性占满（2026-10-06 二次定稿）：全表唯一无宽列 = 弹性列，独吃全部余量（引擎对
      // 多个无宽列是均分——规格要占满就必须只有它一个弹性）；minWidth 是拖拽/双击自适应
      // 的钳制下限非布局保底，窄视口余量小规格随之收窄。拖动/自适应即物化为 px，此后由
      // 填充列接管余量
      minWidth: 160,
      lockedWhen: (row) => (row as PosLine).productId != null,
    },
    {
      key: 'unit',
      title: '单位',
      width: 60,
      align: 'center',
      lockedWhen: (row) => (row as PosLine).productId != null,
    },
    {
      key: 'qty',
      title: '数量',
      width: 100,
      align: 'right',
      inputMode: 'decimal',
      minimalDecimal: true,
      emptyDefault: '1',
      // 基线视同空（2026-10-05 第四面对齐定稿）：无效行（未填商品）基线 1 不算数据——
      // 浏览留白/警示不触发/编辑从空开始，组件三面单源（cell.ts isBaselineBlank）
      baselineBlankWhen: (row) => !isEffectiveLine(row as PosLine),
      // 零值红字警示：数量 0 的行不进合计、不随单提交（filled 过滤 qty > 0）——幽灵行信号
      warnZero: true,
    },
    {
      key: 'listPrice',
      title: '单价',
      width: 110,
      align: 'right',
      inputMode: 'decimal',
      emptyDefault: '0',
      baselineBlankWhen: (row) => !isEffectiveLine(row as PosLine),
      // 零值红字警示：0 = 赠品 or 漏录价的确认提示（合法不拦截，与校验红描边两个通道）
      warnZero: true,
      // 低于进货价红字（warnBelow）：原价就低于进货——折后必然更亏，红在源头
      warnBelow: (row) => belowPurchase(row as PosLine, 'listPrice'),
      onChange: (row) => fns.onBaseChange(row as PosLine),
      // 最近成交价参考（3.2）：点击单价格弹出四档价格参考（保持当前/最近成交价/零售价/进货价）——
      // 显式选用，绝不自动带入；键盘流零破坏（默认高亮"保持当前"，Enter 即普通跳格）
      suggest: fns.priceSuggest,
      // 浏览态千分位（编辑态裸值，与折扣率 % 同款"浏览带格式、编辑裸值"哲学）
      format: (row) => groupDigits(String((row as PosLine).listPrice ?? '')),
    },
    {
      key: 'discountRate',
      title: '折扣率',
      width: 90,
      align: 'right',
      inputMode: 'decimal',
      minimalDecimal: true,
      emptyDefault: '100',
      baselineBlankWhen: (row) => !isEffectiveLine(row as PosLine),
      // 语义值域落格钳制（与 normRate/契约 discountRateSchema 同口径 0.01–100）：显示=生效，
      // 消除"输 150% 显示 150、生效 100"的分裂
      min: MIN_DISCOUNT_PERCENT,
      max: MAX_DISCOUNT_PERCENT,
      onChange: (row) => fns.onBaseChange(row as PosLine),
      // 基线输入列显示时机（2026-09-29 二次定稿）：空行（isEffectiveLine 为假）基线不算数据
      // ——显示空白，行生效即显示基线（弱色 100%）；用户改过的非基线值任何时候都显示
      // （空行先录 88% 再打名称是合法流，藏用户数据是错误）。基线悬停可见——组件原生
      // data-placeholder=emptyDefault 落格提示。浏览带 % 编辑裸值；存储/契约仍是裸百分比
      weakWhen: (row) => String((row as PosLine).discountRate ?? '').trim() === '100',
      format: (row) => {
        const v = String((row as PosLine).discountRate ?? '').trim();
        return v === '' ? '' : `${v}%`;
      },
    },
    {
      key: 'unitPrice',
      title: '折后单价',
      width: 110,
      align: 'right',
      inputMode: 'decimal',
      emptyDefault: '0',
      baselineBlankWhen: (row) => !isEffectiveLine(row as PosLine),
      warnZero: true,
      // 低于进货价红字（warnBelow）：实际成交价口径——单价看着正常、折扣打穿照样红
      // （单价 10 × 折扣 50% = 折后 5 < 进货 6）
      warnBelow: (row) => belowPurchase(row as PosLine, 'unitPrice'),
      onChange: (row) => fns.onUnitPriceChange(row as PosLine),
      format: (row) => groupDigits(String((row as PosLine).unitPrice ?? '')),
    },
    {
      key: 'amount',
      title: '金额',
      width: 110,
      align: 'right',
      editable: false,
      // 派生列显示时机（2026-09-29 二次定稿，用户拍板"有数据才显示"）：行生效
      // （isEffectiveLine，与 filled/合计同口径）才显示——空行是壳不算数据，留白
      // （演进：实色 0.00 → 弱色 0.00 → 留白）；生效行恒实色（真算值，缺数量/单价按 0 兜底）
      format: (row) => {
        const l = row as PosLine;
        return isEffectiveLine(l)
          ? groupDigits(lineAmountText(l.unitPrice ?? '0', l.qty ?? '0'))
          : '';
      },
    },
    // 税率（2026-09-26 价外税口径）：价外加收的税率，自由输入 0–100 两位小数（候选下拉
    // 展示常用法定档，纯参考同单价格面板）；默认 0 = 不加收（DEFAULT_TAX_PERCENT 唯一事实源，
    // 系统不判断税率合法性——填几客户多付几）；换商品保留手改值（税率跟交易性质不跟档案）。
    // 显示时机与折扣率同款（2026-09-29 二次定稿）：空行基线 0 不算数据留白（悬停提示 0）、
    // 行生效即弱色实显 0%；非基线值任何时候都显示。列序位于金额之后、税额之前
    // （税率×金额=税额 的算式阅读序，与详情抽屉一致）
    {
      key: 'taxRate',
      title: '税率',
      width: 72,
      align: 'right',
      // 显隐归开票模式独占（columns 增删通道）：面板勾掉税列会把 columnVisibility 落盘，
      // 压住之后每次模式点亮（2026-10-09 用户复现的"开票失效"）——hideable:false 关闭
      // 偏好通道，存量坏 hidden 由 loadCols 读取过滤自动愈合
      hideable: false,
      inputMode: 'decimal',
      minimalDecimal: true,
      emptyDefault: String(DEFAULT_TAX_PERCENT),
      // 语义值域落格钳制（与 normTax/契约 taxRateSchema 同口径 0–100）：输 150 落格即 100，
      // 显示=生效（此前 normTax 只在提交时静默钳制，格子仍显示 150）
      min: 0,
      max: 100,
      suggest: fns.taxRateSuggest,
      // 浏览态带 % 后缀（与折扣率同款"浏览带格式、编辑裸值"）；0 为默认不加收 → 弱色实显；
      // 存储/契约是裸百分比数字
      weakWhen: (row) => String((row as PosLine).taxRate ?? '').trim() === '0',
      format: (row) => {
        const l = row as PosLine;
        const v = String(l.taxRate ?? '').trim();
        if (v === '') return '';
        if (!isEffectiveLine(l) && v === '0') return '';
        return `${v}%`;
      },
    },
    // 税额（计算列只读）：round2(行金额 × 税率/100)，与服务端 taxOf 同口径——预览 = 落库。
    // 价外税计入应收（应收 = Σ行(金额 + 税额) − 优惠），口径与金额列同为折前
    {
      key: 'taxAmount',
      title: '税额',
      width: 90,
      align: 'right',
      // 同税率列：显隐归开票模式独占，不进面板偏好通道（hideable:false）
      hideable: false,
      editable: false,
      // 派生列显示时机同金额（行生效才显示）；免税行（税率 0）的真零税额弱色——对齐详情页
      // （有值但无业务含义），非免税行实色
      weakWhen: (row) => String((row as PosLine).taxRate ?? '').trim() === '0',
      format: (row) => {
        const l = row as PosLine;
        return isEffectiveLine(l)
          ? groupDigits(taxText(lineAmountText(l.unitPrice ?? '0', l.qty ?? '0'), normTax(l.taxRate)))
          : '';
      },
    },
    // 备注定宽即保底（2026-10-06 二次定稿"搞个最小值"）：若做成无宽弹性列会与规格均分
    // 余量——规格吃不满、备注宽屏下再度胀长（同日首轮问题复发）；110 恒定 = 恒有保底
    { key: 'remark', title: '备注', width: 110, placeholder: '行备注' },
    {
      key: 'code',
      title: '商品编码',
      width: 100,
      editable: false,
      format: (row) => (row as PosLine).code || '—',
      defaultHidden: true,
    },
    {
      key: 'brand',
      title: '品牌',
      width: 90,
      editable: false,
      format: (row) => (row as PosLine).brand || '—',
      defaultHidden: true,
    },
  ];
}
