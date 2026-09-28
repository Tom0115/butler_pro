// C-Lodop 打印服务探测与实例获取（2026-09-28 打印适配层）。
// C-Lodop = 本机打印服务（默认 127.0.0.1:8000，页面注入其 CLodopfuncs.js 后获得
// window.getCLodop 工厂）。探测在模块加载时预启动——检测是异步的（脚本加载+超时），
// 而打印入口的降级决策（是否开占位窗保浏览器手势）发生在点击瞬间，必须同步读缓存。
// 探测结果会话内缓存：中途安装服务需刷新页面生效（可接受，装一次的事）。

// 用到的 Lodop 表面（坐标接受 "10mm" 这类带单位字符串；未列方法不声明——类型只覆盖消费面）
export interface ClodopInstance {
  PRINT_INIT(taskName: string): unknown;
  // 授权语句（发行授权，四段参数）；空串 = 试用版（打印件带试用水印）
  SET_LICENSES(a: string, b: string, c: string, d: string): unknown;
  // orient: 1 纵向 / 2 横向；宽高可传 "241mm" 或 0.1mm 数值；name 自定义纸张名（可空）
  SET_PRINT_PAGESIZE(orient: number, width: string | number, height: string | number, name: string): unknown;
  SET_PRINTER_INDEXA(printerNameOrIndex: string | number): unknown;
  // 全局样式：作用于其后新增的项（字体/字号/加粗等）
  SET_PRINT_STYLE(prop: string, value: string | number): unknown;
  ADD_PRINT_TEXT(top: string | number, left: string | number, width: string | number, height: string | number, text: string): unknown;
  // 行式明细：innerHTML 渲染表格（样式随 html 走）
  ADD_PRINT_TABLE(top: string | number, left: string | number, width: string | number, height: string | number, html: string): unknown;
  // 直接送打（无对话框静默打印）
  PRINT(): unknown;
}

declare global {
  interface Window {
    getCLodop?: () => ClodopInstance;
  }
}

const SERVICE_BASE = 'http://localhost:8000';
const PROBE_TIMEOUT_MS = 2500;

type ProbeState = 'pending' | 'ready' | 'unavailable';
let state: ProbeState = 'pending';

// 预启动探测：注入官方函数脚本，onload 后 getCLodop 即工厂；失败/超时记不可用
(function probe() {
  if (typeof window === 'undefined') return;
  const script = document.createElement('script');
  script.src = `${SERVICE_BASE}/CLodopfuncs.js?priority=1`;
  const timer = window.setTimeout(() => finish(), PROBE_TIMEOUT_MS);
  const finish = () => {
    window.clearTimeout(timer);
    state = typeof window.getCLodop === 'function' ? 'ready' : 'unavailable';
    script.remove();
  };
  script.onload = () => finish();
  script.onerror = () => finish();
  document.head.append(script);
})();

// 同步可用性（读预探测缓存）：入口据此决定走 C-Lodop 静默打印还是浏览器打印降级
export function clodopAvailable(): boolean {
  return state === 'ready';
}

export function getClodop(): ClodopInstance | null {
  if (!clodopAvailable() || typeof window.getCLodop !== 'function') return null;
  try {
    return window.getCLodop();
  } catch {
    // 服务进程中途退出等异常：按不可用处理，让调用方走降级
    return null;
  }
}
