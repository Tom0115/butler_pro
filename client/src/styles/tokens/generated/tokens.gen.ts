export const palette = {
  "white": "#ffffff",
  "neutral": {
    "50": "#f5f7f9",
    "100": "#eaedf0",
    "200": "#dce0e4",
    "300": "#c7cdd2",
    "400": "#a1a8af",
    "500": "#6e767e",
    "600": "#5e666f",
    "700": "#4f5861",
    "800": "#3a434d",
    "900": "#1f2a34",
    "950": "#09151f"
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
    "50": "#fef5ed",
    "100": "#fde9d9",
    "200": "#fdd8bb",
    "300": "#ffbc89",
    "400": "#f7923e",
    "500": "#ee8122",
    "600": "#db7522",
    "700": "#8d4300",
    "800": "#6b3309",
    "900": "#431c03",
    "950": "#240c01"
  },
  "error": {
    "50": "#fff4f3",
    "100": "#ffe6e4",
    "200": "#ffd4d1",
    "300": "#ffb7b4",
    "400": "#f88686",
    "500": "#df6065",
    "600": "#cb4450",
    "700": "#a32839",
    "800": "#801b2b",
    "900": "#510315",
    "950": "#2c0209"
  }
} as const;
export const semantic = {
  "surface": {
    "canvas": "#f5f7f9",
    "card": "#ffffff",
    "sunken": "#eaedf0",
    "hover": "#eaedf0",
    "pressed": "#dce0e4",
    "selected": "#e1eeff",
    "disabled": "#eaedf0",
    "dark": "#1f2a34",
    "darkDeep": "#09151f",
    "mask": "rgba(9, 21, 31, 0.5)"
  },
  "ink": {
    "strong": "#1f2a34",
    "body": "#1f2a34",
    "secondary": "#5e666f",
    "aux": "#6e767e",
    "placeholder": "#6e767e",
    "disabled": "#a1a8af",
    "inverse": "#ffffff",
    "inverseWeak": "#c7cdd2"
  },
  "line": {
    "divider": "#dce0e4",
    "control": "#c7cdd2",
    "controlHover": "#a1a8af",
    "interactive": "#3272d3"
  },
  "primary": {
    "base": "#3272d3",
    "hover": "#4989e6",
    "pressed": "#1e54ab",
    "bg": "#e1eeff",
    "surface": "#f1f7ff",
    "border": "#cce2ff",
    "text": "#1e54ab"
  },
  "success": {
    "base": "#2a8441",
    "hover": "#459a58",
    "pressed": "#0f6528",
    "bg": "#d6f7dd",
    "surface": "#e9fded",
    "border": "#bceec6",
    "text": "#0f6528"
  },
  "warning": {
    "base": "#db7522",
    "hover": "#ee8122",
    "pressed": "#8d4300",
    "bg": "#fde9d9",
    "surface": "#fef5ed",
    "border": "#fdd8bb",
    "text": "#8d4300"
  },
  "error": {
    "base": "#cb4450",
    "hover": "#df6065",
    "pressed": "#a32839",
    "bg": "#ffe6e4",
    "surface": "#fff4f3",
    "border": "#ffd4d1",
    "text": "#a32839"
  },
  "info": {
    "base": "#107e9a",
    "hover": "#1e95b5",
    "pressed": "#0a5f75",
    "bg": "#d4f3ff",
    "surface": "#ecf9ff",
    "border": "#b5e9fd",
    "text": "#0a5f75"
  },
  "elevation": {
    "none": "none",
    "subtle": "0 1px 2px rgba(9, 21, 31, 0.05)",
    "card": "0 1px 3px rgba(9, 21, 31, 0.08), 0 1px 2px rgba(9, 21, 31, 0.04)",
    "overlay": "0 4px 12px rgba(9, 21, 31, 0.1)",
    "modal": "0 8px 24px rgba(9, 21, 31, 0.12)"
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
    "15": {
      "size": "15px",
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
    "easeStandard": "cubic-bezier(0.2, 0, 0, 1)",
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
