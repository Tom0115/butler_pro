// 剪贴板复制（2026-09-26，D11 开票清单）：navigator.clipboard 仅安全上下文可用
// （https / localhost），局域网 http 部署下不存在——降级 textarea + execCommand 兜底，
// 两条路径都不通才报失败（调用方 toast）
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard != null) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 权限拒绝等场景走降级
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
