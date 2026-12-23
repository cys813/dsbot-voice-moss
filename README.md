# dsbot-voice-moss

把 DS Bot 输入框右侧那个语音按钮，换成 **MOSS-Live 实时双讲**（全双工、可打断）。

## 它到底做了什么

- 在 DSH 客户端槽位 `conversation.input.right` 注册一个电话按钮（id `moss-voice`，order 101）。
- 点它 → 父页面申请麦克风 → `POST /speech/call/open?embed=1&session=<当前会话>` → 内嵌返回的通话页。
- CSS 接管掉两个旧按钮：`.bt-voice`（DS Bot 自带的「语音对话」，回合制 ASR→文本→TTS）和 `.dsa-group`（dsh-moss-live 自带的左键，避免两个电话按钮并存）。

它**不含**音频链路，也**不持有** key。MOSS 中继、`dsh_task` 工具桥、通话记录都在 `dsh-moss-live` 里。

## 依赖（必须同时满足）

1. `dsh-moss-live` 已安装并**启用**（未启用时 `/speech/call/open` 是 404，面板会直接告诉你去启用）。
2. 有 MOSS API Key：`https://platform.moss.cn`（按量计费），填在 moss-live 的插件配置 `apiKey`、环境变量 `MOSS_API_KEY`，或插件目录里的 `.moss-api-key`。
3. `@mossai/mosslive` 与 `ws` 能被解析（本机 profile 的 `node_modules` 里已经存在，无需重装）。

## 安装（DSHM）

产物目录：`plugins/dsbot-voice-moss`。用宿主的插件安装通道装成 bundle，例如：

```text
plugin_manager action=install_bundle target=<绝对路径>/plugins/dsbot-voice-moss
```

装完**必须重启应用**才挂载；重启前列表里看不到不等于失败。

## 验证

重启后：

```bash
curl -s http://127.0.0.1:3120/voice-moss/status
# {"plugin":"dsbot-voice-moss","version":"0.1.0","slot":"conversation.input.right",...}
```

再确认输入框右侧只剩一个电话按钮、点下去弹出「实时语音」面板。

离线自检（不联网、不需要 key）：

```bash
npm run check
```

## 回滚

`plugin_manager action=remove_bundle target=dsbot-voice-moss` 并重启。DS Bot 原来的语音按钮会自动回来（CSS 隐藏规则随插件一起撤掉）。

## 已知限制

- 两条隐藏规则依赖 DS Bot 与 moss-live 当前的类名（`bt-voice` / `dsa-group`）。上游改类名会让旧按钮重新出现——不会坏功能，只是多一个按钮；改 `client.js` 里那两行即可。
- 一次只能一通电话（moss-live 的中继按设计是单会话）。
- 面板挂在输入框上方，占据右下角；手机竖屏会把高度压到 `100vh - 150px`。
