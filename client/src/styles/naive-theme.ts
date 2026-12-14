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
      borderRadiusTiny: corner.chip,
      borderRadiusSmall: corner.control,
      textColor: ink.body,
      textColorText: ink.body,
      textColorGhost: ink.body,
    },
    Input: {
      textColor: ink.body,
      textColorDisabled: ink.secondary,
      suffixTextColor: ink.secondary,
    },
    Select: {
      peers: {
        InternalSelection: {
          textColor: ink.body,
          textColorDisabled: ink.secondary,
          arrowColor: ink.body,
        },
        InternalSelectMenu: {
          optionTextColor: ink.body,
          optionTextColorActive: primary.text,
          optionTextColorPressed: primary.pressed,
        },
      },
    },
    DatePicker: {
      itemTextColor: ink.body,
      panelTextColor: ink.body,
      arrowColor: ink.body,
    },
    Form: {
      labelTextColor: ink.secondary,
    },
    Checkbox: {
      textColor: ink.body,
      textColorDisabled: ink.secondary,
    },
    Radio: {
      textColor: ink.body,
      textColorDisabled: ink.secondary,
    },
    Pagination: {
      itemTextColor: ink.body,
      jumperTextColor: ink.body,
      buttonIconColor: ink.body,
      buttonIconColorHover: ink.body,
      buttonIconColorPressed: ink.body,
      itemBorderRadius: corner.chip,
      peers: {
        Select: {
          peers: {
            InternalSelection: {
              borderRadius: corner.chip,
            },
          },
        },
      },
    },
    Dropdown: {
      optionTextColor: ink.body,
      optionTextColorHover: ink.body,
      optionTextColorActive: primary.text,
      optionTextColorChildActive: primary.text,
    },
    Popselect: {
      peers: {
        InternalSelectMenu: {
          optionTextColor: ink.body,
          optionTextColorActive: primary.text,
          optionTextColorPressed: primary.pressed,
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
      borderRadius: corner.chip,
      textColor: ink.body,
      textColorCheckable: ink.body,
      textColorHoverCheckable: ink.body,
      textColorPressedCheckable: ink.body,
    },
    DataTable: {
      thColor: surface.sunken,
      thTextColor: ink.secondary,
      thFontWeight: '600',
      tdColorHover: surface.hover,
      borderColor: line.divider,
      fontSizeMedium: '13px',
      tdTextColor: ink.body,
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
