import type { GlobalThemeOverrides } from 'naive-ui';
import { palette } from './tokens/palette.gen.ts';
import { tiers } from './tokens/tiers.ts';
import { corner, error, ink, info, line, primary, success, surface, warning } from './tokens/semantic.ts';
import { withAlpha } from './tokens/index.ts';

export const naiveThemeOverrides = buildNaiveThemeOverrides();

export function buildNaiveThemeOverrides(): GlobalThemeOverrides {
  return {
    common: {
      primaryColor: primary.base,
      primaryColorHover: primary.hover,
      primaryColorPressed: primary.pressed,
      primaryColorSuppl: primary.base,
      successColor: success.base,
      successColorHover: success.hover,
      successColorPressed: success.pressed,
      successColorSuppl: success.base,
      warningColor: warning.base,
      warningColorHover: warning.hover,
      warningColorPressed: warning.pressed,
      warningColorSuppl: warning.base,
      errorColor: error.base,
      errorColorHover: error.hover,
      errorColorPressed: error.pressed,
      errorColorSuppl: error.base,
      infoColor: info.base,
      infoColorHover: info.hover,
      infoColorPressed: info.pressed,
      infoColorSuppl: info.base,
      bodyColor: surface.canvas,
      cardColor: surface.card,
      modalColor: surface.card,
      popoverColor: surface.card,
      tableColor: surface.card,
      tableHeaderColor: surface.sunken,
      inputColor: surface.card,
      inputColorDisabled: surface.disabled,
      actionColor: surface.sunken,
      hoverColor: surface.hover,
      pressedColor: palette.neutral[200],
      borderColor: line.control,
      dividerColor: line.divider,
      textColorBase: ink.body,
      textColor1: ink.strong,
      textColor2: ink.body,
      textColor3: ink.secondary,
      textColorDisabled: ink.disabled,
      placeholderColor: ink.placeholder,
      iconColor: ink.secondary,
      iconColorHover: ink.body,
      closeIconColor: ink.secondary,
      closeIconColorHover: ink.secondary,
      closeIconColorPressed: ink.secondary,
      clearColor: ink.placeholder,
      clearColorHover: ink.secondary,
      clearColorPressed: ink.secondary,
      borderRadius: corner.control,
      borderRadiusSmall: corner.minor,
      fontFamily: tiers.font.sans,
      fontFamilyMono: tiers.font.mono,
      baseColor: ink.inverse,
      scrollbarColor: withAlpha(ink.strong, 0.2),
      scrollbarColorHover: withAlpha(ink.strong, 0.35),
      fontWeightStrong: '600',
      boxShadow1: tiers.shadow.xs,
      boxShadow2: tiers.shadow.md,
      boxShadow3: tiers.shadow.lg,
    },
    Button: {
      borderRadiusTiny: corner.minor,
      borderRadiusSmall: corner.chip,
      textColor: palette.neutral[800],
      textColorText: palette.neutral[800],
      textColorGhost: palette.neutral[800],
    },
    Input: {
      textColor: palette.neutral[800],
      textColorDisabled: ink.secondary,
      suffixTextColor: ink.secondary,
    },
    Select: {
      peers: {
        InternalSelection: {
          textColor: palette.neutral[800],
          textColorDisabled: ink.secondary,
          arrowColor: palette.neutral[800],
        },
        InternalSelectMenu: {
          optionTextColor: palette.neutral[800],
        },
      },
    },
    DatePicker: {
      itemTextColor: palette.neutral[800],
      panelTextColor: palette.neutral[800],
      arrowColor: palette.neutral[800],
    },
    Form: {
      labelTextColor: ink.secondary,
    },
    Checkbox: {
      textColor: palette.neutral[800],
      textColorDisabled: ink.secondary,
    },
    Radio: {
      textColor: palette.neutral[800],
      textColorDisabled: ink.secondary,
    },
    Pagination: {
      itemTextColor: palette.neutral[800],
      jumperTextColor: palette.neutral[800],
      buttonIconColor: palette.neutral[800],
      buttonIconColorHover: palette.neutral[800],
      buttonIconColorPressed: palette.neutral[800],
      itemBorderRadius: corner.chip,
    },
    Dropdown: {
      optionTextColor: palette.neutral[800],
      optionTextColorHover: palette.neutral[800],
    },
    Popselect: {
      peers: {
        InternalSelectMenu: {
          optionTextColor: palette.neutral[800],
        },
      },
    },
    Message: {
      closeBorderRadius: corner.minor,
    },
    Empty: {
      textColor: ink.secondary,
    },
    Tag: {
      textColor: palette.neutral[800],
      textColorCheckable: palette.neutral[800],
      textColorHoverCheckable: palette.neutral[800],
      textColorPressedCheckable: palette.neutral[800],
    },
    DataTable: {
      thColor: surface.sunken,
      thTextColor: ink.secondary,
      thFontWeight: '600',
      tdColorHover: surface.hover,
      borderColor: line.divider,
      fontSizeMedium: '13px',
      tdTextColor: palette.neutral[800],
    },
    Card: {
      borderRadius: corner.container,
      closeBorderRadius: corner.minor,
    },
    Modal: {
      peers: {
        Card: {
          borderRadius: corner.overlay,
          closeBorderRadius: corner.minor,
        },
      },
    },
    Dialog: {
      borderRadius: corner.overlay,
      closeBorderRadius: corner.minor,
    },
    Drawer: {
      closeBorderRadius: corner.minor,
    },
    Notification: {
      borderRadius: corner.container,
      closeBorderRadius: corner.minor,
    },
  };
}
