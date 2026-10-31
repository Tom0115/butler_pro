# 文本清洗与搜索归一（canonical）

> 范围：人能填的文字——名称、编码、规格、别名、备注、品牌名、搜索关键词。
> 目标：**规则只有一页**。看任何代码之前先看这页；这页没写的规则，代码里也不许有。

## 一句话

入库前统统洗一遍（去脏、折全角、trim）；搜索多一道分词展开（符号当分隔、小写、汉字加拼音）；
**编码这类"身份字段"与搜索词袋走不同的清洗**——这是全仓唯一要记住的分叉。

## 一、现有 6 个归一件，各管一件事（不许新增第 7 个）

| 函数 | 位置 | 做什么 | 谁用 | 不这么做会怎样 |
|---|---|---|---|---|
| `stripInvisible` | `packages/api-contracts/src/core/text-field.ts:25` | 剥控制符与零宽族（保留 emoji 连接符 ZWJ/ZWNJ） | 全部清洗的底座 | Excel/网页粘进来的零宽字符 trim 不掉，视觉相同却搜不到、判重对不上 |
| `foldFullwidth` | `text-field.ts:36` | 全角 ASCII 折半角 + 全角空格转半角（**只折宽度，不做 `①`→`1`**） | 编码归一、搜索归一、防重归一 | 全角 `Ｐ1001` 冒充系统号；全角内容在搜索白名单里整段消失 |
| `normalizeNameText` / `nameMatchKey` | `text-field.ts:51` / `:66` | 空白折叠为单空格 + trim（名称语义在可见字符上，空白只做分隔） | 名称类字段入库、按名匹配/联想建 | 「正　　泰」与「正 泰」成两条同形档案，唯一索引形同虚设 |
| `normalize` | `server/src/common/utils/search-text.ts:23` | 折全角 + 剥不可见 + **白名单外全替换成空格** + 小写 + trim | 建 `search_text`、查询分词 | 符号混进词袋撑大索引、词边界判断变脏 |
| `normalizeForDup` | `server/src/modules/product/item/product-duplicate.ts:11` | 剥不可见 + 折全角 + **删掉全部空白** + 小写 | 商品防重（名+规格+品牌）比对 | 「可口可乐 500ml」与「可口可乐500ml」判成两个，弹窗防不住 |
| `normalizeCodeInput` / `isReservedAutoCode` | `packages/api-contracts/src/product/product.ts:159` / `:164` | 剥不可见 + 折全角 + trim（**保留符号**） | 商品编码入库、保留段判定 | 见下节分叉 |

规矩：**新字段先归类**——它是「存进去给人看的」→ 长度 + `stripInvisible`；「拿来比身份」→ `nameMatchKey` / `normalizeForDup`；「拿来搜」→ `normalize`；「拿来当标识（编码/单号）」→ `normalizeCodeInput` 这一类。
**不许在调用点复制规则**（历史上商品的防重归一自己写了一遍全角折叠，改成调用 `foldFullwidth` 才收口）。

## 二、三层管线

| 层 | 动作 | 例 |
|---|---|---|
| 写库 | 归类清洗（上表第 1~3、6 行） | 填 `ＡＢＣ` → 落库 `ABC`；填 `可乐 ` → 落库 `可乐` |
| 建索引 | `buildSearchText` 逐词 `normalize` + 汉字补拼音全拼/首字母，空格拼成一列存 `products.search_text` | `可乐` → `可乐 kele kl` |
| 查询 | `splitKeywords` 用同一个 `normalize` 切开，多词 AND 全命中 | 输 `kl` / `kele` / `可乐` 都命中 |

拼音只在**建索引侧**生成，查询侧不做反查；查询侧的唯一动作就是"洗 + 切"。

## 三、唯一分叉：编码是身份，搜索是词袋

| | 编码（身份） | 搜索词袋 |
|---|---|---|
| 符号 | **保留**（`A/B-1001` 原样落库） | **变空格**（`A/B` 拆成 `a`、`b` 两个词） |
| 为什么 | 要印在单据上、要唯一、要精确 | 搜索是"按词命中"，符号不是词 |
| 长度 | 按清洗后字符数算（前导空格 trim 掉） | 不适用 |

因此有两条看起来重复、其实目的不同的清洗：`normalizeCodeInput`（保符号）与 `normalize`（符号当分隔）。
**判据**：这个字符串是"某个东西的名字"还是"用来找东西的线索"？前者保原样，后者变词。

## 四、输入 → 落库 → 搜得到吗

| 你填/输 | 落库值 | 搜索能命中吗 |
|---|---|---|
| `ＡＢＣ`（全角） | `ABC` | 能，输 `abc` / `ABC` |
| `Ｐ1001` | — 被拒（保留段，全角也拦） | — |
| `A/B-1001` | `A/B-1001` 原样 | 能，输 `A`、`B`、`1001` 任一（多词则 AND） |
| `!!!` / `🍺` | 原样 | **不能**：归一后词条为空，它对搜索零贡献；输 `!!!` 等于没输关键词（列出全部），见坑 144 的姊妹情形 |
| `可乐` | `可乐` | 能，输 `可乐` / `kele` / `kl` |
| `正　　泰` | `正 泰` | 能，且与 `正 泰` 视为同名 |

## 五、改这块之前的三条规矩

1. **先改这一页，再改代码**（口径先落文档；文档和图谱不一致时以本页为准，改代码顺手改本页）。
2. **归一动作只许一处实现**：要新形态就在上表加一行并给单测，不在调用点写 `.replace(...)`。
3. **改契约/归一必须同时动测试**：契约 `packages/api-contracts/src/tests/product.test.ts`、搜索 `server/src/common/utils/search-text.test.ts`、防重 `server/src/modules/product/item/product-duplicate.test.ts`。

## 六、相关文档

- 搜索机制、品牌检索、规模上限与三条重审触发器：`docs/REQUIREMENTS.md` 5.4
- 踩坑全文：`docs/pitfalls.md` 106（零宽拆词）/ 142（链式 transform 仍是必填）/ 144（全角绕过保留段、全角搜不到）
- 对象级 refine 只许落在终端 schema：`docs/conventions/api.md`
