import type { GlobalThemeOverrides } from 'naive-ui';
import { fontFamily, palette, radius, seed, semantic, shadow } from './tokens';

// naive-ui 主题覆盖：App.vue 的 n-config-provider 与 api/toast.ts 的 discrete API 共用
// （discrete 实例在组件树外，此前主题覆盖对它失效——toast 一直是 naive 默认皮）。
// 全部取值自 styles/tokens/（seed 种子 + semantic 语义层）；naive 对颜色做 JS 运算
// （hover 态合成等），因此这里必须是具体 hex 而非 var()
export function buildNaiveThemeOverrides(): GlobalThemeOverrides {
  return {
    common: {
      // 交互 accent（blue-600 系）与错误链（red-600 系）
      primaryColor: semantic.primary,
      primaryColorHover: semantic.primaryHover,
      primaryColorPressed: semantic.primaryPressed,
      primaryColorSuppl: semantic.primarySuppl,
      errorColor: semantic.error,
      errorColorHover: semantic.errorHover,
      errorColorPressed: semantic.errorPressed,
      errorColorSuppl: semantic.errorHover,
      successColor: semantic.success,
      successColorHover: palette.green[500],
      successColorPressed: palette.green[700],
      successColorSuppl: palette.green[500],
      warningColor: semantic.warning,
      warningColorHover: palette.amber[400],
      warningColorPressed: palette.amber[600],
      warningColorSuppl: palette.amber[400],
      infoColor: palette.sky[600],
      infoColorHover: palette.sky[500],
      infoColorPressed: palette.sky[700],
      infoColorSuppl: palette.sky[500],
      // 圆角：md 6 = 控件默认（品类带 2-6 的中心值，antd 同值）；xs 4 = 小方件
      // （checkbox/Tag 等，档位清单见 tokens/semantic.ts radius）
      borderRadius: radius.md,
      borderRadiusSmall: radius.xs,
      // 控件高度三档（密度种子归口 seed，品类定标依据见其注释）
      heightMedium: seed.controlHeightMedium,
      heightSmall: seed.controlHeightSmall,
      // 中性骨架：边框/分隔线/各面底色/文字三档（zinc 阶）。
      // divider 归强线档（shadcn Separator = bg-border = zinc-200，结构性分隔）
      borderColor: semantic.line,
      dividerColor: semantic.line,
      bodyColor: semantic.surface,
      cardColor: semantic.surface,
      modalColor: semantic.surface,
      popoverColor: semantic.surface,
      tableColor: semantic.surface,
      tableHeaderColor: semantic.surfaceMuted,
      textColorBase: semantic.textStrong,
      textColor1: semantic.textStrong,
      textColor2: semantic.textMuted,
      textColor3: semantic.textFaint,
      placeholderColor: semantic.textFaint,
      iconColor: palette.zinc[500],
      iconColorHover: palette.zinc[900],
      iconColorPressed: semantic.textStrong,
      iconColorDisabled: palette.zinc[300],
      fontFamily,
      // 三档阴影与 --bp-shadow-xs/sm/md 同源（naive 弹层默认吃这三档）
      boxShadow1: shadow.xs,
      boxShadow2: shadow.sm,
      boxShadow3: shadow.md,
    },
    // 组件级：弹层走 lg（10px）= shadcn Dialog 档；Dialog 内容内距 p-6 = 24px（shadcn
    // DialogContent 源码）；Card 覆盖保留 xl 与页面卡同档（存量 NCard 已退役，防回潮）。
    // 输入焦点环保留 naive 默认（2px@30% 浅环，2026-10-05 用户定稿——shadcn 的 3px@50%
    // 深环在本应用观感偏重，不跟随）。
    // Tag 圆角用 xs 固定档（4px，2026-10-05 两连走查定稿——shadcn Badge 药丸观感过圆
    // 弃用，6px 仍"太大不协调"再降一档；4px 是行业方角标签通行值（antd/Element）且与
    // checkbox 小件固定档同域）
    Card: { borderRadius: radius.xl },
    Dialog: { borderRadius: radius.lg, padding: '24px' },
    Modal: { borderRadius: radius.lg },
    Tag: { borderRadius: radius.xs },
    // checkbox 圆角单独指固定档：naive 的 checkbox 圆角取 borderRadiusSmall（随全局
    // 刻度缩放），但 shadcn Checkbox 源码 = rounded-[4px] 固定值不随 --radius 缩放
    // （2026-10-05 用户走查：14px 方框配 6px 过圆）
    Checkbox: { borderRadius: radius.xs },
  };
}
