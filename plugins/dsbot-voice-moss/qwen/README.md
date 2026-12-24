# Qwen Real-Time 版本（开发分支 `feat/qwen-realtime`）

把实时语音的「嘴和耳朵」从 MOSS-Live 换成 ModelGo 上的 **qwen3.8-omni-flash-realtime**，DSH 继续当脑子。

## 实测结论（2026-12-24）

同一把 ModelGo key 跑通了：

```
wss://api.modelgo.ai/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime
Authorization: Bearer <mgk_...>
```

- 握手 `101` → `session.created` → `session.updated`
- 一轮文本输入 → `response.created` → `response.audio.delta` ×N → `response.audio_transcript.done`（实际回「你好！」）→ `response.done`

两个坑，写在这里免得再踩：

1. **文档写的是 `api.modelgo.com`，但那把 key 只认 `api.modelgo.ai`。** 换 host 直接 `401 api_key_not_found`——两个网关的 key 空间不同。DSH 里配置的 baseURL 是 `.ai`，就用 `.ai`。
2. **`/v1/realtime` 不存在**，网关上正确路径是 **`/api-ws/v1/realtime`**。试 `/v1/realtime`、`/realtime`、`/v1/ws/realtime` 全是 404。

## 协议要点

- 上行输入：**16 kHz / 16-bit LE / 单声道 PCM**
- 下行输出：**24 kHz / 16-bit LE / 单声道 PCM**
- `session.update.audio.input.format = {type:'pcm', sample_rate:16000}`，输出同理 24000
- `turn_detection: {type:'server_vad'}` 时服务端下发 `input_audio_buffer.speech_started`，客户端停下播放并发 `response.cancel`（打断）
- 单连接最长 30 分钟，按 `response.done` 里的 usage 结算；握手 402 = 余额不足

## 结构

```
qwen/relay.mjs   宿主侧中继：本地 WS 服务 + 上游 WS + 事件翻译 + 工具调用骨架
qwen/client.js   客户端：16k 采集、24k 播放、VAD 打断
stage.js         舞台 UI（纯 DOM，不依赖 React）
```

## 跑起来

```bash
npm i ws                      # 中继需要 ws（端侧 profile 里已有同名包）
QWEN_KEY=$DSH_SECRET_MODELGO_KEY node qwen/relay.mjs --port 17862
curl -s http://127.0.0.1:17862/qwen/health
```

客户端是参考实现，**没有**注册进 profile，不影响现在装着的 MOSS 版本。

## 还没做（这个分支的剩余工作）

1. **工具调用回填**：模型发 `response.function_call_arguments.done` 时，目前只回一句「暂时无法执行任务」。要接的话：中继把 objective 交给宿主 → 宿主丢给当前会话/子代理 → 结果用 `function_call_output` 回填并 `response.create`。
2. **真机音频**：鸿蒙 WebView 里 16 kHz AudioContext + ScriptProcessor 的实际表现没验；播放端 24 kHz 混音也没在真机听过。
3. **打断手感**：现在完全依赖服务端 VAD，没有本地能量兜底。
4. **接入面板**：还没有像主干那样的「输入框右侧按钮」，目前只能单独开页面试。
5. **音色**：`session.update` 里没有指定 voice，用的是模型默认音色；可选音色清单要查百炼官方事件文档。
