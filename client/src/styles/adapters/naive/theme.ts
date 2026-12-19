import type { GlobalThemeOverrides } from 'naive-ui';
import { corner, error, info, ink, plane, primary, success, warning } from '../../tokens/index.ts';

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
      textColorBase: ink.body,
      textColor1: ink.strong,
      textColor2: ink.body,
      textColor3: ink.secondary,
      borderRadius: corner.control,
      borderRadiusSmall: corner.minor,
      scrollbarBorderRadius: corner.chip,
    },
    Alert: {
      borderRadius: corner.container,
      closeBorderRadius: corner.minor,
    },
    Button: {
      borderRadiusTiny: corner.chip,
    },
    Card: {
      borderRadius: corner.container,
      closeBorderRadius: corner.minor,
    },
    Dialog: {
      borderRadius: corner.overlay,
      closeBorderRadius: corner.minor,
    },
    Descriptions: {
      borderRadius: corner.container,
    },
    Dropdown: {
      optionTextColorActive: primary.text,
      optionTextColorChildActive: primary.text,
    },
    Drawer: {
      borderRadius: corner.overlay,
      closeBorderRadius: corner.minor,
    },
    Image: {
      toolbarBorderRadius: corner.overlay,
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
    Tabs: {
      tabBorderRadius: corner.control,
      closeBorderRadius: corner.minor,
    },
    Upload: {
      borderRadius: corner.container,
    },
  };
}
