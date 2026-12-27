# Codex Dashboard

给 Windows 版 Codex 输入栏加上八个独立的用量面板。鼠标悬停看详情，点击固定，左右方向键切换，按 Esc 收起。窄窗口会优先保留图标，滚轮可横向浏览。

![历史用量、5 小时额度和上下文面板并排预览，使用示例数据](codex/preview.png)

## 安装或升级

需要 Microsoft Store 版 `OpenAI.Codex`、Windows PowerShell 5.1 和 Node.js 22.15 或更高版本。运行时无需 npm 依赖或 Codex++。

1. [下载源码压缩包](https://github.com/lyfiiu/codex-dashboard/archive/refs/heads/main.zip)，完整解压。
2. 保存工作，从系统托盘完全退出 ChatGPT / Codex。
3. 双击 `codex\Install.cmd`。以后从桌面 **Codex Dashboard** 快捷方式启动。使用原图标可启动普通版。
4. 打开本地 Codex 会话。新会话通常要在第一条消息产生本地记录后才有数据。

启动器通过 Windows 应用激活接口加载桌面端，在 `127.0.0.1` 打开临时调试端口。**本机其他程序也可能访问调试接口，请仅在可信电脑使用。** 完全退出客户端可关闭该端口。此项目为第三方工具，使用桌面端内部页面结构，客户端升级可能影响显示。

## 看懂读数

| 入口 | 展开后的内容 |
| --- | --- |
| 速度 | 最近调用的输出速率、首个事件等待时间和趋势。按本地事件时间估算，可能包含工具等待 |
| Token | 会话累计、本轮与最近调用、输入和输出、适用的 API 单价 |
| 缓存 | 读取量占输入量的比例、最近调用命中率及趋势 |
| 历史 | 本机总用量、今日与近七天、十四天柱状图、模型分布及美元等价费用 |
| 指纹 | 请求与记录的型号、服务端指纹、可选行为采样及前三个候选 |
| 5h | 剩余额度条、本地重置日期和时间、倒计时、耗尽预测及本轮自动继续 |
| 7d | 周额度条、本地重置日期和时间、倒计时及耗尽预测 |
| 圆环 | 最近调用占用、可用空间、构成比例、压缩次数与最近一次压缩前后的用量变化 |

状态栏约每 1.25 秒检查当前本地会话。历史统计读取 `CODEX_HOME` 下的 `sessions` 和 `archived_sessions`，包括运行时能解压的归档。不同账号共用同一目录时，历史会合并。额度来自本地快照，缺少近期样本时暂停预测。上下文构成按可见内容估算，压缩后的数字取下一次调用。金额按 API 单价换算，订阅扣费以实际账单为准。详见[统计方法与自定义费率](codex/PRICING.md)。

## 两个需要确认的操作

**检测模型指纹**　点击指纹图标，再点「检测模型指纹」。在 Windows 确认后，使用本机 Codex CLI 对当前记录的模型、提供方和推理档发起一次临时只读采样，会消耗额度。采样使用单独的数字题，最长等待 120 秒。检测结果仅保留在辅助进程内存中。服务端未上报指纹时仍可做行为检测。候选权重只表示这次采样在参考库中的相似度，无法验证历史模型身份或证明模型被替换。

**5h 自动继续**　在任务运行或因额度失败后，打开 5h 面板，开启「本轮耗尽后自动继续一次」并确认。默认关闭，一次只跟踪一个本地订阅会话的一轮任务。请保持桌面端与面板运行。可在原会话关闭开关。

只有确认该轮因 5 小时额度耗尽失败，且重置后重新核验账号、工作区、额度、原轮次和队列通过，才会通过 [Codex CLI 队列](https://developers.openai.com/codex/cli/reference/#codex-queue)向原会话排队发送一次「继续」。不会根据预测时间发送。原会话出现新一轮、已有排队消息或账号不符时取消。投递结果不明确时不会重发。入队后的实际执行取决于客户端，会沿用原任务权限并消耗额度。

## 本地文件与卸载

- 安装目录沿用 `%LOCALAPPDATA%\Programs\CodexAntigrative`，兼容旧快捷方式。程序不改写应用包和登录配置。统计在本机计算，面板不另存对话副本。防止重复入队的标记只含会话和轮次标识。
- 可用 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File codex\Install.ps1 -NoStart` 只安装。运行 `codex\Uninstall.cmd` 后完全退出客户端即可卸载并关闭端口。单独设置的费率文件保留。

## 验证与来源

在项目根目录运行 `npm test` 检查解析、计费、指纹和续跑条件。使用已安装的 Microsoft Edge，运行 `npm ci` 和 `npm run test:ui` 可验证模拟桌面中的布局和交互，生成 `ui-results` 中的示例截图。这些测试不会向模型发起请求或给真实会话排队。

本项目独立维护。主题、部分格式化与缓存计算源自 [Antigrative Dashboard](https://github.com/ATtacK030130/antigrative-dashboard/tree/322a0524dcaa0575004b65270ceb7468aadd8ac3)，保留 [MIT 许可](LICENSE)。行为采样采用 [ModelTrace](https://github.com/xqy2006/ModelTrace/tree/9dfc8ae9e6a162b5a7f27e088bf7db7e2ecca6ab) 的评分器和参考库，附[来源与校验说明](codex/modeltrace/SOURCE.md)及[许可](codex/modeltrace/LICENSE)。
