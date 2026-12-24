# Qwen Real-Time 版本（开发分支 `feat/qwen-realtime`）

把实时语音的「嘴和耳朵」从 MOSS-Live 换成 ModelGo 上的 **qwen3.8-omni-flash-realtime**，DSH 继续当脑子。

## 为什么要另写，而不是改配置

| | MOSS-Live（现状） | Qwen Real-Time（本分支） |
|---|---|---|
| 协议 | `@mossai/mosslive` + 它自己的事件名 + 本地中继 | OpenAI Realtime 兼容：`session.update` / `input_audio_buffer.append` / `response.audio.delta` / `conversation.item.create` |
| 通话页 | MOSS 自带 demo，同源 iframe，只能接管样式 | 我们自己写，没有 iframe，音频直接在页面里收发 |
| 鉴权 | MOSS key | ModelGo key（`$DSH_SECRET_*`，中继代持） |
| 工具调用 | `dsh_task` 由 MOSS 中继注入 | 要在 `session.update` 里自带 tools，并把结果写回 `conversation.item.create` |

结论：换模型 = 换整条链路，中继和通话页都要重做。

## 结构

```
qwen/relay.mjs   宿主侧中继：本地 WS 服务 + 上游 WS + 事件翻译 + 工具调用回填
qwen/client.js   客户端：麦克风 PCM16 采集、播放队列、打断、舞台 UI
```

## 会话参数（默认值，待实测确认）

- 上游：`wss://api.modelgo.ai/v1/realtime?model=qwen3.8-omni-flash-realtime`
- 鉴权：`Authorization: Bearer <key>`（ModelGo 的 OpenAI 兼容网关；realtime 是否同域、是否要 `model` 走 query 还是 `session.update`，**未验证**）
- 音频：输入 `pcm16` / 24 kHz；输出 `pcm16` / 24 kHz
- 打断：检测到人声 → 清播放队列 + 发 `response.cancel`

## 工具调用（尚未接线）

`dsh_task(objective)` 这层要自己接：模型发 `response.function_call_arguments.done` → 中继交给宿主 → 宿主把任务丢给当前会话 → 结果作为 `function_call_output` 回填并触发新的 `response.create`。
宿主那侧调用哪个服务（`ctx.sessionController.prompt` 还是 subagent），需要按 DSH 当前版本核对，**未做**。

## 已知未验证项（这个分支的全部风险）

1. ModelGo 是否对外开放 realtime 端点、路径与鉴权格式。
2. 该模型是否支持 `pcm16` 双向音频与工具调用。
3. 浏览器里 24 kHz AudioContext + AudioWorklet 的采集在鸿蒙 WebView 上的表现。
4. 打断阈值（VAD）——目前用最简单的能量门限，需要真机调。

## 怎么试

```bash
QWEN_KEY=$DSH_SECRET_MODELGO_KEY node qwen/relay.mjs        # 起中继（默认 127.0.0.1:17862）
```

客户端目前只在这条分支里作参考实现，没有注册到 profile，不影响已装的 Moss 版本。
