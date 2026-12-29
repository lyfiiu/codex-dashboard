# Codex Dashboard 3.4

Windows 版 Codex 输入栏的八个面板。从原来的 ChatGPT / Codex 图标启动即可。悬停看详情，点击固定，用左右方向键切换，按 Esc 关闭。窄窗口可以横向滚动。

![用量、5 小时额度与缓存保留。并排展示使用模拟数据，实际每次展开一项](codex/preview.png)

## 安装与升级

1. 需要 Windows x64、Microsoft Store 版 `OpenAI.Codex`、Node.js 22.15 或更高版本、.NET 8 Desktop Runtime x64 及 Edge WebView2 Runtime。源码构建还需要 .NET 8 SDK 和 NuGet 网络访问。
2. 完整解压，双击 `codex\Install.cmd`。安装器会注册本地插件市场 `codex-dashboard-local`，调用 Codex CLI 安装插件，并在当前用户的「启动」文件夹注册轻量的窗口监视程序。程序从插件缓存加载面板。无需管理员权限。
3. 正常打开桌面端。若从旧版升级，建议保存工作后完全退出一次桌面端，以关闭旧启动方式曾开启的调试端口。新版不使用该端口。
4. 可在 Codex 插件设置中停用 Codex Dashboard。运行 `codex\Uninstall.cmd` 可停止监视程序、取消预约、删除登录启动项并移除插件及其本地市场。用户费率配置、最近一次检测结果、WebView2 缓存和防重复记录可能保留在 `%LOCALAPPDATA%\CodexDashboard`。

[官方插件架构](https://developers.openai.com/plugins/concepts/plugins)提供技能、MCP 和钩子。面板通过 Windows UI Automation 定位输入栏，默认使用 [Win32 子窗口](https://learn.microsoft.com/en-us/windows/win32/winmsg/window-features#child-windows)承载 WebView2，跟随桌面窗口移动和缩放。无法安全挂接或 DPI 模式不匹配时回退到独立附属窗口。面板不修改客户端安装文件或网页结构，也不需要调试端口。插件目录内的 `dashboard-status` 技能可检查最近的挂载状态。客户端更新、多个窗口、重名会话或非标准布局可能影响识别。

## 各面板

| 入口 | 内容 |
| --- | --- |
| 聊天种类 | 会话位置、任务环境、识别依据、模型和 9 种场景对照 |
| 输出速度 | 最近请求的速率、趋势和首字等待时间，按本地事件时间估算 |
| 用量 | 当前会话与本机历史同屏，含本轮和最近调用、输入输出、API 单价与等价费用、14 天趋势、今日和近七天汇总、模型分布 |
| 缓存 | 缓存命中比例与趋势、到期时间或保留估算、不同调用间隔的复用率 |
| 指纹 | 被动核对、回复风格变化和同账号、同工作区、同提供方、同模型的最近一次主动采样 |
| 5h | 余额、本地重置时刻、倒计时、实测与预计耗尽曲线、长期自动激活及本轮自定义续跑 |
| 7d | 周额度、重置时刻、倒计时与跨会话预测 |
| 圆环 | 最近调用占用、可用空间、按可见内容估算的构成比例、压缩次数及压缩前后用量 |

**用量**　输入栏的叠层图标显示当前会话 Token 数。空间足够时，旁边会显示估算的 API 等价费用。展开后，上半部是当前会话，下半部是本机全部会话的历史统计。悬停在柱状图上查看单日 Token 和费用，展开底部的历史构成查看输入、缓存、输出及模型分布。云端聊天的可见文字估算不计入本机历史。

**数据范围**　桌面端路由变化会直接触发刷新，选择或标题变化也会唤醒窗口检测，识别到切换后立即清空旧数据并请求新面板。读取中的旧结果按版本丢弃，最近 5 个会话保留增量读取位置。前台空闲时每次检查后约 65 毫秒复核一次。优先复用输入栏的辅助功能节点，切换、节点失效及定期复核时重新定位。休眠唤醒后重新计算位置和裁切范围，渲染失效时自动重建面板。未切换时当前会话约每 1.25 秒检查一次，其他本机记录约每 8 秒合并。账号额度通过 [Codex App Server](https://learn.chatgpt.com/docs/app-server) 定期读取。5h 和周预测使用同一账号、工作区和重置窗口内所有对话的可用快照，每分钟只取最后一次。只有消耗同一订阅配额的活动才会体现在相应趋势中。样本不足或过期时不预测。历史统计与价格见[统计和费率](codex/PRICING.md)。

**缓存复用率**　1 小时内从最短间隔起，将全部命中的区间合并显示，合计命中次数和样本数。在第一组有未命中的样本处停止。保留时间预测仍按原始分组计算。

**云端聊天**　面板兼容单行和双行输入栏，遇到限额提示时为提示卡和输入文字留出空间。切到其他程序时只关闭浮层菜单。无本地会话日志的云端页面显示账号额度、跨对话趋势、共享采样、本地历史与当前可见文字的粗略 Token 估算。估算不含未显示的历史，可能含界面文字。无法读取云端实际逐次用量、缓存、上下文或后台指纹时保留空值。仅本地订阅会话支持续跑。识别有歧义时不会从其他对话借用用量。

## 聊天种类怎么判

输入栏显示 **ChatGPT 云端**、**Codex Cloud** 或对应的本地、远程类型。展开可查看会话位置、任务环境、主机类型、脱敏路由和识别依据。[云端 Work 历史可以跨设备同步](https://learn.chatgpt.com/docs/whats-new)，[连接的电脑可以执行需要本机文件的步骤](https://learn.chatgpt.com/docs/whats-new/devday-2026)。[Codex Cloud](https://learn.chatgpt.com/docs/cloud) 的任务由 Codex 管理。能否在另一端的 ChatGPT 历史里看到一条任务，不能单独用来判断执行主机。

![聊天种类详情对照，使用模拟数据](codex/chats.png)

### 判定顺序

1. Windows 组件传入已挂载的桌面端进程号和启动时刻。面板监听对应主进程的当前日志，从 `IAB_LIFECYCLE` 导航通知提取 `ownerRoutePath`、窗口号、时间。只解析会话引用和 `hostId`。同名会话也能按 ID 切换。不会将日志行、原始路径、项目名或会话 ID 写入诊断状态。
2. 对临时引用，只读查询 `CODEX_HOME/.codex-global-state.sqlite` 中的 `client-thread-bindings-v1`，找到真实 ID。`local-chatgpt:` 和 `client-new-thread:` 都是客户端别名。用 `thread-project-membership-host-ids` 交叉核对主机。
3. 用 ID 查询 `CODEX_HOME/sqlite/codex.db` 的 `local_thread_catalog` 和 `local_thread_catalog_hosts`。本机线程还要匹配 `state_5.sqlite` 中的有效记录，才读取对应的本机用量、允许本机操作。默认的 `CODEX_HOME` 为 `%USERPROFILE%\.codex`。
4. 已验证的桌面端版本为 `26.1218.14179.0`。其会话历史将两条云端 Work 样本列为 `kind=chatgpt, isWork=true`，目录对应 `conversation_origin=tpp`。Codex 云任务样本列为 `kind=codex, hostId=durable`。这些是当前版本的实测映射，客户端更新可能改变字段。面板运行时使用本机已有的只读元数据，无需额外请求聊天记录。

| 常见场景 | 会话与任务 | 当前识别依据 |
| --- | --- | --- |
| [Dot](https://learn.chatgpt.com/docs/dots/tasks-and-memory) | Dot 主对话，管理多个任务 | 桌面端 `/dots/…` 主对话路由 |
| ChatGPT 云端 | ChatGPT 历史 | `/c/<id>`、`/g/<项目>/c/<id>` 或 ChatGPT 目录 |
| ChatGPT 云端 · Work | 同步的工作会话 | ChatGPT 目录中 `conversation_origin=tpp` |
| 云端 + 电脑 | 云端聊天可调用获准的本机工具 | ChatGPT 会话另有已连接电脑的状态 |
| Work 本地 | 旧版本机 Work 历史 | 本机线程来源 `codex_work_desktop` |
| Codex Local | 本机项目目录 | 线程路由与本机索引一致 |
| Codex Worktree | 本机独立 Git 工作树 | 本机线程对应工作树路径或工作树环境 |
| Codex Cloud | 独立云端任务 | `/local/<id>?hostId=durable` 或对应的 durable 主机映射 |
| Codex SSH | SSH 主机的远程项目 | 远程路由及 SSH 主机标记 |

上述是面板归纳的 9 种常见场景。全屏文档里的浮动聊天沿用当前会话 ID，忽略文档标题。Dot 的任务子会话根据各自的路由判断。桌面端共用 `/local/` 路由的前缀。权限菜单、输入框样式、聊天正文和项目位置都不能决定会话归属。Instant、Thinking 和临时聊天单独标记。没有路由时，只允许用唯一标题匹配目录作提示。重名、多个活动窗口、未解析的别名或来源冲突时显示待识别。仅靠标题不能读取某个本地线程的用量或触发其操作。

## 模型核对

默认开启被动检查，不额外发送模型请求。它对照请求和调用记录，汇总同型号的相符与差异次数，并记录可用的服务端指纹变化。[OpenAI 对 system_fingerprint 的说明](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/)将它描述为后端配置标记。缺失时直接显示「未提供」。

另一路检查在本地统计最终回复中的标点、换行和排版特征，比较同账号、同提供方、同型号、相近语言的历史回复。跳过过短、代码为主的输出与过程消息，积累至少 10 条历史样本后显示风格距离的经验百分位。取最近至多 80 条参考样本。这个启发式指标未经身份识别校准，任务和写作要求都会影响结果。[相关研究](https://arxiv.org/abs/2610.28434)也指出，可区分程度取决于模型的相似性与文本证据。

**主动采样**　需要时点击「检测模型指纹」，在 Windows 确认后由本机 CLI 执行一次独立的临时只读数字题。不会把当前聊天用作采样输入。检测会消耗额度，120 秒超时。结果以账号、工作区、提供方、完整模型名分开保存在本机。相同模型的不同推理档位可以共用，缺少精确型号时不显示其他型号的报告。

## 5h 面板的两个开关

- **每次 5h 重置后检测指纹**　长期设置，默认关闭，需在系统确认框中开启。每次读取到服务端的新周期时间，重新核验账号、工作区和额度。重置后用已选的本机模型采样一次，消耗额度并尝试启动下个窗口。云端页面只允许使用有同模型本地记录的订阅模型。状态跨重启保存，每个窗口最多执行一次。错过 5 小时的旧窗口直接跳过，尚无新重置时间时等待读数。可随时关闭后续采样。3.0 的单次预约仍按原授权执行一次。
- **本轮耗尽后自动继续一次**　默认关闭。在本机任务运行或刚因额度耗尽失败时，先在原聊天输入栏写好纯文字（最多 1600 个字符），无需按发送。打开 5h 菜单里的续跑开关，核对并确认发送内容。只在打开开关时读取一次聊天栏。空白时默认使用「继续」，无法读取时不预约。修改已确认的内容请关闭再开启。本轮确因 5h 耗尽失败，并且官方额度恢复、账号及工作区一致、原轮次未变、会话空闲且队列为空时，才向原线程排队一次。自定义内容通过本机 App Server 的标准输入提交。入队后的执行由客户端决定，会沿用原任务权限并消耗额度。开始新一轮会取消旧轮次的续跑。面板只在运行内存中保留已确认的文字和续跑授权，不改写或清空聊天栏。后续编辑不会更改预约。

两个开关彼此独立。请保持桌面端与面板运行，睡眠和退出期间无法准时执行。预测时间不触发操作。

## 开发与许可

在根目录运行 `npm test`。使用 `dotnet run --project tools/layout` 检查四档缩放下的输入栏和限额卡布局。使用 Microsoft Edge，运行 `npm ci` 和 `npm run test:ui` 可测试独立面板、深浅色、不同宽度、WebView 消息桥及模拟云端页面。执行 `dotnet publish native/CodexDashboard.csproj -c Release -o codex/bin` 编译原生组件。构建分发包时请包含 WebView2 SDK 的 LICENSE.txt。

本项目独立维护。主题、部分格式化与缓存计算源自 [Antigrative Dashboard](https://github.com/ATtacK030130/antigrative-dashboard/tree/322a0524dcaa0575004b65270ceb7468aadd8ac3)，保留 [MIT 许可](LICENSE)。数字行为采样使用 [ModelTrace](https://github.com/xqy2006/ModelTrace/tree/9dfc8ae9e6a162b5a7f27e088bf7db7e2ecca6ab) 的评分器和参考库，附[来源与校验说明](codex/modeltrace/SOURCE.md)及[许可](codex/modeltrace/LICENSE)。
