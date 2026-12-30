# Codex Dashboard · Windows

完整解压后双击 `Install.cmd`，从托盘完全退出 ChatGPT / Codex，然后从桌面 **Codex Dashboard** 快捷方式启动。需要 Windows x64、Microsoft Store 版桌面端和 Node.js 22.15+。启动时会开启随机的本机调试端口，本机其他程序可能访问此接口。仅在可信电脑使用，完全退出客户端即可关闭。

在各个本机 Codex 会话的 **5h → 任务续跑** 中分别选择 1 至 10 次并打开开关。空闲会话可预约下一轮。续跑、手动指纹检测与自动激活各自在第一次使用时确认，同一账号和工作区下重启后仍然记住。

把要发送的文字、附件和引用留在原聊天栏。5h 额度耗尽导致任务中断后，额度恢复时会点击原聊天栏的发送键。发送内容以当时的草稿为准，空白时填入「继续」。多个会话依次发送，切换后请保留原会话的侧栏入口。退出客户端会结束续跑预约。

卸载时运行 `Uninstall.cmd`。

[操作说明](https://github.com/lyfiiu/codex-dashboard) · [计价规则](PRICING.md) · [指纹库来源](modeltrace/SOURCE.md)
