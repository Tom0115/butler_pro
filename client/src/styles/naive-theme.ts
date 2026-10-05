import type { GlobalThemeOverrides } from 'naive-ui';
import { fontFamily, palette, radius, semantic, shadow } from './tokens';

// hex → rgba（焦点环取 50% 透明度用；shadcn 源码 ring-ring/50 同语义）
function rgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// naive-ui 主题覆盖：App.vue 的 n-config-provider 与 api/toast.ts 的 discrete API 共用
// （discrete 实例在组件树外，此前主题覆盖对它失效——toast 一直是 naive 默认皮）。
// 全部取值自 styles/tokens.ts 单源；naive 对颜色做 JS 运算（hover 态合成等），
// 因此这里必须是具体 hex 而非 var()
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
      // 圆角：md = 控件默认（shadcn rounded-md = 8），sm = 小件（shadcn rounded-sm = 6）
      borderRadius: radius.md,
      borderRadiusSmall: radius.sm,
      // 控件高度（shadcn Button/Input 源码：h-9 = 36 默认 / h-8 = 32 sm / h-10 = 40 lg，
      // heightLarge 40 与 naive 默认一致不动）
      heightMedium: '36px',
      heightSmall: '32px',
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
    // DialogContent 源码）；Tag = 药丸（shadcn Badge rounded-full）；Card 覆盖保留 xl 与
    // 页面卡（shadcn Card rounded-xl）同档（存量 NCard 已退役，防回潮）
    Card: { borderRadius: radius.xl },
    Dialog: { borderRadius: radius.lg, padding: '24px' },
    Modal: { borderRadius: radius.lg },
    Tag: { borderRadius: '9999px' },
    // 输入焦点环（shadcn Input 源码：focus-visible:border-ring + ring-[3px] ring-ring/50；
    // ring 取主色，warning/error 态同款各配一色）
    Input: {
      borderFocus: `1px solid ${semantic.primary}`,
      boxShadowFocus: `0 0 0 3px ${rgba(semantic.primary, 0.5)}`,
      borderFocusWarning: `1px solid ${semantic.warning}`,
      boxShadowFocusWarning: `0 0 0 3px ${rgba(semantic.warning, 0.5)}`,
      borderFocusError: `1px solid ${semantic.error}`,
      boxShadowFocusError: `0 0 0 3px ${rgba(semantic.error, 0.5)}`,
    },
  };
}
