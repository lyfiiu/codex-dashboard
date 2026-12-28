# Codex Dashboard 3.1

Windows 版 Codex 输入栏的九个用量面板。从原来的 ChatGPT / Codex 图标启动即可。悬停看详情，点击固定，用左右方向键切换，按 Esc 关闭。窄窗口可以横向滚动。

![聊天种类、5 小时额度与缓存保留。并排展示使用模拟数据，实际每次展开一项](codex/preview.png)

## 安装与升级

1. 需要 Windows x64、Microsoft Store 版 `OpenAI.Codex`、Node.js 22.15 或更高版本、.NET 8 Desktop Runtime x64 及 Edge WebView2 Runtime。源码构建还需要 .NET 8 SDK 和 NuGet 网络访问。
2. 完整解压，双击 `codex\Install.cmd`。安装器会注册本地插件市场 `codex-dashboard-local`，调用 Codex CLI 安装插件，并在当前用户的「启动」文件夹注册轻量的窗口监视程序。程序从插件缓存加载面板。无需管理员权限。
3. 正常打开桌面端。若从旧版升级，建议保存工作后完全退出一次桌面端，以关闭旧启动方式曾开启的调试端口。新版不使用该端口。
4. 可在 Codex 插件设置中停用 Codex Dashboard。运行 `codex\Uninstall.cmd` 可停止监视程序、取消预约、删除登录启动项并移除插件及其本地市场。用户费率配置、最近一次检测结果、WebView2 缓存和防重复记录可能保留在 `%LOCALAPPDATA%\CodexDashboard`。

[官方插件架构](https://developers.openai.com/plugins/concepts/plugins)提供技能、MCP 和钩子。这里的输入栏通过 Windows UI Automation 识别桌面窗口，使用独立的 WebView2 窗口覆盖输入栏空白区域。它不会修改签名客户端。插件目录内的 `dashboard-status` 技能可检查最近的挂载状态。客户端更新、多个窗口、重名会话或非标准布局可能影响识别。

## 各面板

| 入口 | 内容 |
| --- | --- |
| 聊天种类 | 会话位置、任务环境、识别依据、模型和 8 种场景对照 |
| 输出速度 | 最近请求的速率、趋势和首字等待时间，按本地事件时间估算 |
| Token | 会话累计、本轮与最近调用、输入输出、API 单价与等价费用 |
| 缓存 | 缓存命中比例与趋势、到期时间或保留估算、不同调用间隔的复用率 |
| 历史 | 本地记录总计、模型分布、14 天趋势、今日和近七天费用 |
| 指纹 | 被动核对、回复风格变化和同账号、同工作区、同提供方、同模型的最近一次主动采样 |
| 5h | 余额、本地重置时刻、倒计时、实测与预计耗尽曲线、长期自动激活及本轮自定义续跑 |
| 7d | 周额度、重置时刻、倒计时与跨会话预测 |
| 圆环 | 最近调用占用、可用空间、按可见内容估算的构成比例、压缩次数及压缩前后用量 |

**数据范围**　选择或标题变化会唤醒窗口检测，识别到切换后立即清空旧数据并请求新面板。读取中的旧结果按版本丢弃，最近 5 个会话保留增量读取位置。前台无事件时约每 110 毫秒加上读取耗时复核一次。未切换时当前会话约每 1.25 秒检查一次，其他本机记录约每 8 秒合并。账号额度通过 [Codex App Server](https://learn.chatgpt.com/docs/app-server) 定期读取。5h 和周预测使用同一账号、工作区和重置窗口内所有对话的可用快照，每分钟只取最后一次。只有消耗同一订阅配额的活动才会体现在相应趋势中。样本不足或过期时不预测。历史统计与价格见[统计和费率](codex/PRICING.md)。

**云端聊天**　面板兼容单行和双行输入栏，遇到限额提示时为提示卡和输入文字留出空间。切到其他程序时只关闭浮层菜单。无本地会话日志的云端页面显示账号额度、跨对话趋势、共享采样、本地历史与当前可见文字的粗略 Token 估算。估算不含未显示的历史，可能含界面文字。无法读取云端实际逐次用量、缓存、上下文或后台指纹时保留空值。仅本地订阅会话支持续跑。识别有歧义时不会从其他对话借用用量。

## 聊天种类怎么判

[Chat 和 Work 正在合并](https://learn.chatgpt.com/docs/whats-new/chat-and-work)，同一条聊天可以从问答进入工作任务。Instant、Thinking 属于推理选项，项目属于组织方式，临时聊天另作标记。下表是面板按使用场景划分的 8 类，功能和可见标记随版本与工作区权限变化。

| 面板场景 | 历史或任务位置 | 识别信号 |
| --- | --- | --- |
| ChatGPT 云端 | 普通问答和新版统一入口的工作任务，通常可以跨设备继续 | ChatGPT 入口或输入栏标记，无本地 Work 绑定 |
| Work 云端 | 独立 Work 入口下的云端工作 | Work 入口与环境标记 |
| 云端 + 电脑 | 云端调度，按授权使用连接电脑上的工具 | 工具栏显示已连接或正在使用此电脑 |
| Work 本地 | 本地 Work 历史留在原电脑 | 本地 Work 绑定、来源标记或 Work Local 标记 |
| Codex Local | 直接使用本机项目目录 | Codex 的此电脑环境或本机 Codex 线程匹配 |
| Codex Worktree | 本机独立 Git 工作树 | Worktree 标记或匹配的工作树目录 |
| Codex Cloud | 独立云端任务环境 | Codex 入口与 Cloud 环境标记 |
| Codex SSH | 远程主机的项目目录 | Codex 入口与 SSH 主机标记 |

[本机访问](https://learn.chatgpt.com/docs/enterprise/cloud-local-access)需要连接和授权。权限菜单只说明有设置入口。看不到连接状态时，保留云端类别。面板只使用界面标记和标题匹配的本机索引，忽略消息中自述的运行位置。只有唯一匹配的本地会话才能使用相应操作。重名、隐藏入口或未暴露环境时，部分属性会待识别。参见 [ChatGPT 使用说明](https://learn.chatgpt.com/docs/get-started-with-chatgpt)、[Codex 环境](https://learn.chatgpt.com/docs/environments/modes) 和 [远程连接](https://learn.chatgpt.com/docs/remote-connections)。

## 模型核对

默认开启被动检查，不额外发送模型请求。它对照请求和调用记录，汇总同型号的相符与差异次数，并记录可用的服务端指纹变化。[OpenAI 对 system_fingerprint 的说明](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/)将它描述为后端配置标记。缺失时直接显示「未提供」。

另一路检查在本地统计最终回复中的标点、换行和排版特征，比较同账号、同提供方、同型号、相近语言的历史回复。跳过过短、代码为主的输出与过程消息，积累至少 10 条历史样本后显示风格距离的经验百分位。取最近至多 80 条参考样本。这个启发式指标未经身份识别校准，任务和写作要求都会影响结果。[相关研究](https://arxiv.org/abs/2610.28434)也指出，可区分程度取决于模型的相似性与文本证据。

**主动采样**　需要时点击「检测模型指纹」，在 Windows 确认后由本机 CLI 执行一次独立的临时只读数字题。不会把当前聊天用作采样输入。检测会消耗额度，120 秒超时。结果以账号、工作区、提供方、完整模型名分开保存在本机。相同模型的不同推理档位可以共用，缺少精确型号时不显示其他型号的报告。

## 5h 面板的两个开关

- **每次 5h 重置后检测指纹**　长期设置，默认关闭，需在系统确认框中开启。每次读取到服务端的新周期时间，重新核验账号、工作区和额度。重置后用已选的本机模型采样一次，消耗额度并尝试启动下个窗口。云端页面只允许使用有同模型本地记录的订阅模型。状态跨重启保存，每个窗口最多执行一次。错过 5 小时的旧窗口直接跳过，尚无新重置时间时等待读数。可随时关闭后续采样。3.0 的单次预约仍按原授权执行一次。
- **本轮耗尽后自动继续一次**　默认关闭。先编辑文本框，默认「继续」，最多 1600 个字符。在任务运行或刚因额度失败时打开开关，核对确认框中的消息。本轮确因 5h 耗尽失败，并且官方额度恢复、账号及工作区一致、原轮次未变、会话空闲且队列为空时，才向原线程排队一次。自定义内容通过本机 App Server 的标准输入提交。入队后的执行由客户端决定，会沿用原任务权限并消耗额度。开始新一轮会取消旧轮次的续跑。用户草稿及续跑授权仅保留在运行中的面板内。

两个开关彼此独立。请保持桌面端与面板运行，睡眠和退出期间无法准时执行。预测时间不触发操作。

## 开发与许可

在根目录运行 `npm test`。使用 `dotnet run --project tools/layout` 检查四档缩放下的输入栏和限额卡布局。使用 Microsoft Edge，运行 `npm ci` 和 `npm run test:ui` 可测试独立面板、深浅色、不同宽度、WebView 消息桥及模拟云端页面。执行 `dotnet publish native/CodexDashboard.csproj -c Release -o codex/bin` 编译原生组件。构建分发包时请包含 WebView2 SDK 的 LICENSE.txt。

本项目独立维护。主题、部分格式化与缓存计算源自 [Antigrative Dashboard](https://github.com/ATtacK030130/antigrative-dashboard/tree/322a0524dcaa0575004b65270ceb7468aadd8ac3)，保留 [MIT 许可](LICENSE)。数字行为采样使用 [ModelTrace](https://github.com/xqy2006/ModelTrace/tree/9dfc8ae9e6a162b5a7f27e088bf7db7e2ecca6ab) 的评分器和参考库，附[来源与校验说明](codex/modeltrace/SOURCE.md)及[许可](codex/modeltrace/LICENSE)。
