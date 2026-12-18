import type { GlobalThemeOverrides } from 'naive-ui';
import { corner, elevation, error, icon, info, ink, line, plane, primary, scale, state, stroke, success, warning, withAlpha } from '../../tokens/index.ts';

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
      bodyColor: plane.canvas,
      cardColor: plane.card,
      modalColor: plane.elevated,
      popoverColor: plane.elevated,
      tableColor: plane.card,
      tableHeaderColor: plane.header,
      inputColor: plane.card,
      inputColorDisabled: state.disabled,
      actionColor: plane.sunken,
      hoverColor: state.hover,
      pressedColor: state.pressed,
      borderColor: stroke.control,
      dividerColor: line.divider,
      textColorBase: ink.body,
      textColor1: ink.strong,
      textColor2: ink.body,
      textColor3: ink.secondary,
      textColorDisabled: ink.disabled,
      placeholderColor: ink.placeholder,
      iconColor: icon.secondary,
      iconColorHover: icon.body,
      closeIconColor: icon.secondary,
      closeIconColorHover: icon.secondary,
      closeIconColorPressed: icon.secondary,
      clearColor: icon.placeholder,
      clearColorHover: icon.secondary,
      clearColorPressed: icon.secondary,
      borderRadius: corner.control,
      borderRadiusSmall: corner.minor,
      fontFamily: scale.font.sans,
      fontFamilyMono: scale.font.mono,
      baseColor: ink.inverse,
      scrollbarColor: withAlpha(ink.strong, 0.2),
      scrollbarColorHover: withAlpha(ink.strong, 0.35),
      fontWeightStrong: scale.fontWeight.strong,
      boxShadow1: elevation.subtle,
      boxShadow2: elevation.overlay,
      boxShadow3: elevation.modal,
    },
    Button: {
      borderRadiusTiny: corner.chip,
    },
    Card: {
      borderRadius: corner.container,
      closeBorderRadius: corner.minor,
    },
    DataTable: {
      thTextColor: ink.label,
      fontSizeMedium: scale.text[13].size,
    },
    Dialog: {
      borderRadius: corner.overlay,
      closeBorderRadius: corner.minor,
    },
    Dropdown: {
      optionTextColorActive: primary.text,
      optionTextColorChildActive: primary.text,
    },
    Drawer: {
      closeBorderRadius: corner.minor,
    },
    Form: {
      labelTextColor: ink.secondary,
    },
    Message: {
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
    Notification: {
      borderRadius: corner.container,
      closeBorderRadius: corner.minor,
    },
    Pagination: {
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
    Popselect: {
      peers: {
        InternalSelectMenu: {
          optionTextColorActive: primary.text,
        },
      },
    },
    Select: {
      peers: {
        InternalSelectMenu: {
          optionTextColorActive: primary.text,
        },
      },
    },
    Tag: {
      borderRadius: corner.chip,
    },
  };
}
