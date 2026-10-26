import { z } from 'zod';

// ---------------------------------------------------------------------------
// zod 全局文案（2026-10-26）：zod 默认吐英文，而它的 message 会原样进用户可见输出——
// 服务端 ZodValidationPipe 把 issue.message 拼进 BizException 的 message 与 details，
// 前端 defineApi 校验失败直接 toast 它。裸 min/max/enum 没写 message 的地方因此会说
// "Too big: expected string to have <=100 characters"。
//
// 这里挂 zod 官方 zhCN 词条做兜底（显式 message 优先，不会被覆盖）：
//   z.string().max(100)        → 数值过大：期望 string <=100 字符
//   z.array().min(1)           → 数值过小：期望 array >=1 项
//   z.enum(['enabled'])        → 无效选项：期望以下之一 "enabled"
//
// 为什么放契约包而不是各端 main.ts：schema 在契约包里定义与执行，语言就该跟着 schema
// 走；两端各写一行等于两处可漂移的配置，且将来新端（脚本、后台任务）默认漏掉。
//
// 副作用模块：本文件被 index.ts 转发导出，加载即生效。勿加 sideEffects:false 到包
// package.json（会让打包器把本文件摇掉，配置静默失效）。
// ---------------------------------------------------------------------------
z.config(z.locales.zhCN());

/** 标记：本模块的唯一作用是加载副作用（上面那一行），导出此常量便于测试断言模块已加载 */
export const ZOD_LOCALE = 'zh-CN' as const;
