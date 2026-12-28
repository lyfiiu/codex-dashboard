# 本机用量与 API 等价费用

**金额是估算值。** 仪表盘按已保存的调用记录和下表标准 API 单价换算美元。实际订阅消耗、折扣、优先级、服务商收费、工具费、地区附加费和最终账单可能不同。旧记录也采用同一份价目表。

## 数据范围

- 历史来自本机 `CODEX_HOME` 下的 `sessions` 和 `archived_sessions`，默认位于用户目录的 `.codex`。支持 `.jsonl` 及运行时可解压的 `.jsonl.zst`。无法读取的记录会跳过。已删除、未下载或无用量记录的会话不在统计内。多账号共用同一目录时，历史汇总覆盖该目录下全部账号。
- 会话按 ID 去重，优先使用活动目录。同一调用的 `token_usage_record` 与 `token_count` 使用累计计数的增量，不重复相加。已有明确来源标记的继承快照不作为新调用。独立的子会话按各自记录计入历史。
- “本次会话”按选中会话计算。今天、近 7 天和近 14 天按本地日历日划分，包含今天。当前会话随新记录更新，其他会话约每 8 秒检查一次。内存中保留按天、按模型的数值汇总、风格特征及近期额度样本，不另存对话明文。缺失的历史记录可能导致按天、按型号的归属不完整。

## 缓存保留

明确的缓存到期字段优先。单独的保留策略或 TTL 只显示策略值。详见 [Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)。

没有到期字段时，面板按同账号、工作区、提供方和模型统计同一线程内相邻调用记录之间的间隔。输入均至少 1,024 Token，后一次输入未明显缩短，且有缓存计数时才纳入。换模型、压缩上下文、重复快照和跨会话的间隔会跳过。后一次命中至少 1,024 Token 且覆盖上次输入一半以上，记为一次有效复用。

图中每一行列出命中组数、样本数与复用率。每档至少 3 组才参与时长预测，按间隔从小到大检查，到首次低于 50% 时停止。此前达标档位中最长的成功间隔作为预计时长。单独展示最长观测命中。相邻调用时间包含生成耗时，路由和提示前缀变化也会影响命中。预测的时间只用于参考，插件不会为了维持缓存发送消息。

## 换算口径

以百万 Token 为单位。先从输入中扣除缓存读取和明确报告的缓存写入，再分别计价。输出已含推理 Token，不重复加算。写入按 30 分钟保留价估算。单次请求的总输入含缓存，超过 272,000 时整次请求的输入与缓存费率翻倍，输出费率乘 1.5。分档只看单次请求的输入量。

下表为 2026-12-27 核对的美元标准费率，参考 [OpenAI API 价格](https://developers.openai.com/api/docs/pricing) 和各型号说明。横线表示未配置该写入费率。

| 型号 | 输入 | 缓存读取 | 输出 | 缓存写入 |
|---|---:|---:|---:|---:|
| [GPT-6.3 Astra](https://developers.openai.com/api/docs/pricing)、[GPT-6.2 Astra](https://developers.openai.com/api/docs/models/gpt-6.2-astra) | 8 | 0.4 | 40 | 10 |
| [GPT-6.2 Sol](https://developers.openai.com/api/docs/pricing)、[GPT-6.1 Sol](https://developers.openai.com/api/docs/models/gpt-6.1-sol) | 2 | 0.1 | 10 | 2.5 |
| [GPT-6.1 Terra](https://developers.openai.com/api/docs/pricing) | 1 | 0.05 | 5 | 1.25 |
| [GPT-6 Astra](https://developers.openai.com/api/docs/models/gpt-6-astra) | 10 | 1 | 50 | 12.5 |
| [GPT-6 Sol](https://developers.openai.com/api/docs/models/gpt-6-sol) | 2 | 0.2 | 10 | 2.5 |
| [GPT-6 Luna](https://developers.openai.com/api/docs/pricing) | 0.10 | 0.01 | 0.50 | 0.125 |
| [GPT-5.6 Terra](https://developers.openai.com/api/docs/models/gpt-5.6-terra) | 2 | 0.2 | 12 | — |
| [GPT-5.6 Luna](https://developers.openai.com/api/docs/models/gpt-5.6-luna) | 0.2 | 0.02 | 1.2 | — |
| [GPT-5.6 Sol](https://developers.openai.com/api/docs/models/gpt-5.6-sol) | 5 | 0.5 | 30 | 6.25 |

无法确定型号、单价或必要缓存拆分时，仅累计 Token。总金额只包含可计价部分。所有调用均无法计价时金额留空。

## 自定义单价

需要补充或覆盖单价时，在 `%LOCALAPPDATA%\CodexDashboard\pricing.json` 新建 UTF-8 文件。可带 BOM。键名须与调用记录中的型号完全相同。自定义条目会替换该型号的完整内置价格。每个条目至少包含 `input`、`cached` 和 `output`，可选 `write`。如需长上下文收费，同时提供 `threshold` 和 `long`。单价只能填非负数字。该文件不需要账号、地址或密钥。

```json
{
  "gpt-6.3-astra": {
    "input": 8, "cached": 0.4, "output": 40, "write": 10,
    "threshold": 272000,
    "long": {"input": 16, "cached": 0.8, "output": 60, "write": 20}
  }
}
```

保存后待下一次扫描重算历史。格式错误时整份配置不生效，仪表盘回退到内置价格。删除文件可恢复默认。

## 耗尽时间

预测合并同账号、同工作区下所有会话中时长一致且重置时间相近的已用百分比快照，以及约每两分钟读取的官方账号额度。共享额度按时间去重，不累加不同会话看到的相同余额。云端共用同一配额时会影响趋势。缺少账号标识时只用本会话。短窗口看最近一小时，周窗口看最近一天。按分钟去重，额度下降后重新采样。至少需要三个采样分钟和两次上升，短窗口还需覆盖两分钟，周窗口需覆盖十五分钟。按近期线性趋势推算，若预计先重置则不给出耗尽时刻。

最近短窗口样本超过 15 分钟、周样本超过 2 小时，或额度变化太小时暂不预测。该估算不能证明余额已恢复，也不作为自动续跑触发条件。
