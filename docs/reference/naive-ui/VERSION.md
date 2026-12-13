# Naive UI 文档镜像 · 版本口径与更新方法

- 抓取日期：2026-12-13
- 来源：官方 LLM 文档索引 `https://www.naiveui.com/zh-CN/llms.txt` 及其列出的全部 `.md` 直链，共 117 篇（docs/ 21 篇 + components/ 96 篇）
- 线上文档版本：官方最新发布版 2.45.3（changelog 首条即 2.45.3）
- 项目实装版本：client `naive-ui 2.45.3`——抓取时与线上零偏差；后续镜像过期时，存疑 API 以 `node_modules/naive-ui` 的 `.d.ts` 为最终依据
- 更新方法：单篇抓 `https://www.naiveui.com/zh-CN/docs/<name>.md` 或 `https://www.naiveui.com/zh-CN/components/<name>.md`；全量合并版为 `https://www.naiveui.com/zh-CN/llms-full.txt`，但它**不含 changelog**，需单独抓 `docs/changelog.md`（本次镜像即「llms-full.txt 切分 + changelog 单抓」产出）
- **禁连发**：对 naiveui.com 每篇间隔 ≥1 秒，连发会触发限流（SSL 握手失败或连接挂起），失败后等几分钟再试
