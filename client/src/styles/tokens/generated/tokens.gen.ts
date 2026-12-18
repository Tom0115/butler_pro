export const palette = {
  "white": "#ffffff",
  "neutral": {
    "50": "#f5f7f9",
    "100": "#eaedf0",
    "200": "#dce0e4",
    "300": "#c7cdd2",
    "400": "#a1a8af",
    "500": "#6e767e",
    "600": "#5e666e",
    "700": "#51585f",
    "800": "#3c434a",
    "900": "#232a30",
    "950": "#0d151b"
  },
  "primary": {
    "50": "#f1f7ff",
    "100": "#e1eeff",
    "200": "#cce2ff",
    "300": "#accfff",
    "400": "#6fa9fb",
    "500": "#4989e6",
    "600": "#3272d3",
    "700": "#1e54ab",
    "800": "#163f86",
    "900": "#08255a",
    "950": "#031132"
  },
  "info": {
    "50": "#ecf9ff",
    "100": "#d4f3ff",
    "200": "#b5e9fd",
    "300": "#91d8f2",
    "400": "#56b3d1",
    "500": "#1e95b5",
    "600": "#107e9a",
    "700": "#0a5f75",
    "800": "#06495a",
    "900": "#042e39",
    "950": "#01171e"
  },
  "success": {
    "50": "#e9fded",
    "100": "#d6f7dd",
    "200": "#bceec6",
    "300": "#9cdfaa",
    "400": "#6ab87b",
    "500": "#459a58",
    "600": "#2a8441",
    "700": "#0f6528",
    "800": "#064e1a",
    "900": "#00330c",
    "950": "#011a04"
  },
  "warning": {
    "50": "#fdf5ed",
    "100": "#fce9d8",
    "200": "#fad9b9",
    "300": "#fbbe84",
    "400": "#ef9636",
    "500": "#e4871d",
    "600": "#d17b1d",
    "700": "#844803",
    "800": "#673603",
    "900": "#411e00",
    "950": "#220d01"
  },
  "error": {
    "50": "#fff4f2",
    "100": "#ffe7e3",
    "200": "#ffd4ce",
    "300": "#ffb8af",
    "400": "#f8877c",
    "500": "#df6159",
    "600": "#cb4542",
    "700": "#a32a2a",
    "800": "#801c1e",
    "900": "#52040a",
    "950": "#2c0204"
  }
} as const;
export const semantic = {
  "plane": {
    "canvas": "#f5f7f9",
    "card": "#ffffff",
    "elevated": "#ffffff",
    "header": "#fafbfc",
    "sunken": "#eaedf0",
    "inverse": "#232a30",
    "inverseDeep": "#0d151b",
    "mask": "rgba(13, 21, 27, 0.5)"
  },
  "state": {
    "hover": "rgba(35, 42, 48, 0.045)",
    "pressed": "rgba(35, 42, 48, 0.08)",
    "selected": "#e1eeff",
    "disabled": "#f5f7f9",
    "veilHover": "rgba(35, 42, 48, 0.08)",
    "veilPressed": "rgba(35, 42, 48, 0.12)"
  },
  "ink": {
    "strong": "#232a30",
    "body": "#232a30",
    "label": "#51585f",
    "secondary": "#5e666e",
    "aux": "#6e767e",
    "placeholder": "#6e767e",
    "disabled": "#a1a8af",
    "inverse": "#ffffff",
    "inverseWeak": "#c7cdd2"
  },
  "icon": {
    "strong": "#232a30",
    "body": "#232a30",
    "label": "#51585f",
    "secondary": "#5e666e",
    "aux": "#6e767e",
    "placeholder": "#6e767e",
    "disabled": "#a1a8af",
    "inverse": "#ffffff",
    "inverseWeak": "#c7cdd2"
  },
  "line": {
    "hairline": "rgba(35, 42, 48, 0.06)",
    "divider": "rgba(35, 42, 48, 0.1)"
  },
  "stroke": {
    "control": "rgba(35, 42, 48, 0.16)",
    "controlDisabled": "rgba(35, 42, 48, 0.08)",
    "controlHover": "rgba(35, 42, 48, 0.22)",
    "focus": "#3272d3",
    "focusRing": "rgba(50, 114, 211, 0.2)"
  },
  "primary": {
    "base": "#3272d3",
    "hover": "#4989e6",
    "pressed": "#1e54ab",
    "bg": "#e1eeff",
    "tint": "#f1f7ff",
    "border": "#cce2ff",
    "text": "#1e54ab"
  },
  "success": {
    "base": "#2a8441",
    "hover": "#459a58",
    "pressed": "#0f6528",
    "bg": "#d6f7dd",
    "tint": "#e9fded",
    "border": "#bceec6",
    "text": "#0f6528"
  },
  "warning": {
    "base": "#d17b1d",
    "hover": "#e4871d",
    "pressed": "#844803",
    "bg": "#fce9d8",
    "tint": "#fdf5ed",
    "border": "#fad9b9",
    "text": "#844803"
  },
  "error": {
    "base": "#cb4542",
    "hover": "#df6159",
    "pressed": "#a32a2a",
    "bg": "#ffe7e3",
    "tint": "#fff4f2",
    "border": "#ffd4ce",
    "text": "#a32a2a"
  },
  "info": {
    "base": "#107e9a",
    "hover": "#1e95b5",
    "pressed": "#0a5f75",
    "bg": "#d4f3ff",
    "tint": "#ecf9ff",
    "border": "#b5e9fd",
    "text": "#0a5f75"
  },
  "elevation": {
    "none": "none",
    "subtle": "0 1px 2px rgba(13, 21, 27, 0.05)",
    "card": "0 1px 3px rgba(13, 21, 27, 0.08), 0 1px 2px rgba(13, 21, 27, 0.04)",
    "overlay": "0 4px 12px rgba(13, 21, 27, 0.1)",
    "modal": "0 8px 24px rgba(13, 21, 27, 0.12)",
    "edge": "inset 14px 0 12px -12px rgba(13, 21, 27, 0.12), inset 30px 0 24px -24px rgba(13, 21, 27, 0.08)"
  },
  "corner": {
    "minor": "2px",
    "chip": "4px",
    "control": "6px",
    "container": "8px",
    "overlay": "12px"
  }
} as const;
export const scale = {
  "font": {
    "sans": "system-ui, -apple-system, \"Segoe UI\", Roboto, \"Helvetica Neue\", \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei UI\", \"Microsoft YaHei\", \"Noto Sans SC\", sans-serif",
    "mono": "ui-monospace, \"Cascadia Mono\", Consolas, \"SF Mono\", Menlo, \"Liberation Mono\", monospace"
  },
  "fontWeight": {
    "strong": "600"
  },
  "text": {
    "11": {
      "size": "11px",
      "lineHeight": "16px"
    },
    "12": {
      "size": "12px",
      "lineHeight": "18px"
    },
    "13": {
      "size": "13px",
      "lineHeight": "20px"
    },
    "14": {
      "size": "14px",
      "lineHeight": "22px"
    },
    "16": {
      "size": "16px",
      "lineHeight": "24px"
    },
    "18": {
      "size": "18px",
      "lineHeight": "26px"
    },
    "20": {
      "size": "20px",
      "lineHeight": "28px"
    },
    "24": {
      "size": "24px",
      "lineHeight": "32px"
    },
    "30": {
      "size": "30px",
      "lineHeight": "38px"
    }
  },
  "spacingUnit": "4px",
  "spacing": {
    "2": "2px",
    "4": "4px",
    "8": "8px",
    "12": "12px",
    "16": "16px",
    "20": "20px",
    "24": "24px",
    "32": "32px",
    "40": "40px",
    "48": "48px"
  },
  "container": {
    "form": "1040px",
    "formNarrow": "720px",
    "doc": "1160px"
  },
  "layout": {
    "header": 48,
    "tabbar": 40,
    "sidebar": 104,
    "sidebarBrand": 56,
    "sidebarItem": 40,
    "sidebarItemGap": 4,
    "sidebarPanelGap": 8,
    "sidebarPanelMargin": 12,
    "sidebarPanelColumn": 192,
    "sidebarPanelPadX": 12,
    "sidebarPanelPadY": 16
  },
  "radius": {
    "xs": "2px",
    "sm": "4px",
    "md": "6px",
    "lg": "8px",
    "xl": "12px"
  },
  "motion": {
    "fast": "120ms",
    "base": "200ms",
    "slow": "300ms",
    "sidebarPanelClose": "140ms",
    "tabReveal": "200ms",
    "easeStandard": "cubic-bezier(0.4, 0, 0.2, 1)",
    "easeExit": "cubic-bezier(0.4, 0, 1, 1)"
  },
  "zIndex": {
    "dropdown": 1000,
    "sticky": 1020,
    "drawer": 1040,
    "modal": 1060,
    "toast": 1080
  }
} as const;
