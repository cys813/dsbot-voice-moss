# dsbot-voice-moss

把 DS Bot 输入框右侧那个语音按钮，换成 **MOSS-Live 实时双讲**（全双工、可打断），界面用全屏舞台，形状照 DS Bot 自己的语音面板做：圆环、状态行、字幕，下面一排圆形按钮。

## 它到底做了什么

- 在 DSH 客户端槽位 `conversation.input.right` 注册一个电话按钮（id `moss-voice`，order 101）。
- 点它 → 父页面申请麦克风 → `POST /speech/call/open?embed=1&session=<当前会话>` → 把返回的通话页以 iframe 载入。
- 通话页与页面同源（`/speech/app/product/embed.html`），所以插件会读它的 document：注入样式去掉它自己的状态条/按钮/提示，用它的状态点决定圆环相位、用它的对话记录做字幕，并把舞台上的「开始对话 / 静音 / 结束」直接转发成对页面 `#start` / `#mute` / `#stop` 的点击。
- 如果拿不到 document（引擎换到别处、跨源），自动降级：把通话页原样显示在舞台里，不再镜像。
- CSS 接管掉两个旧按钮：`.bt-voice`（DS Bot 自带的「语音对话」，回合制 ASR→文本→TTS）和 `.dsa-group`（dsh-moss-live 自带的左键）。

它**不含**音频链路，也**不持有** key。MOSS 中继、`dsh_task` 工具桥、通话记录都在 `dsh-moss-live` 里。

## 依赖（必须同时满足）

1. `dsh-moss-live` 已安装并**启用**（未启用时 `/speech/call/open` 是 404，舞台会直接告诉你去启用）。
2. 有 MOSS API Key：`https://platform.moss.cn`（按量计费），填在 moss-live 的插件配置 `apiKey`、环境变量 `MOSS_API_KEY`，或插件目录里的 `.moss-api-key`。
3. `@mossai/mosslive` 与 `ws` 能被解析。

## 安装（DSHM）

```text
plugin_manager action=install_bundle target=github:cys813/dsbot-voice-moss
```

装完**必须重启应用**才挂载；重启前列表里看不到不等于失败。

## 验证

重启后：

```bash
curl -s http://127.0.0.1:3120/voice-moss/status
# {"plugin":"dsbot-voice-moss","version":"0.2.0","slot":"conversation.input.right",...}
```

界面：输入框右侧只有一个电话按钮；点开是全屏舞台；麦克风允许后点「开始对话」，状态行和字幕开始跟着通话走。

离线自检（不联网、不需要 key）：

```bash
npm run check
```

## 回滚

`plugin_manager action=remove_bundle target=dsbot-voice-moss` 并重启。DS Bot 原来的语音按钮会自动回来。

## 已知限制

- 两条隐藏规则依赖 `bt-voice` / `dsa-group` 类名；上游改名只会多出一个旧按钮，功能不受影响。
- 舞台上的「开始对话」是把点击转发进通话页。父页面的用户手势一般能被接受，但浏览器自动播放策略若拦下音频，通话页自己的按钮仍可用（降级形态会显示）。
- 一次只能一通电话（moss-live 的中继按设计是单会话）。
- 圆环只有呼吸/语音两种动画，没有真实音量驱动——MOSS 的音频在 iframe 里，父页面拿不到电平。
