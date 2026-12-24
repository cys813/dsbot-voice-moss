/**
 * Qwen Real-Time relay — host half (开发分支 feat/qwen-realtime)。
 *
 * 浏览器页面不直接连 ModelGo：key 留在这边，页面只说一种方言。
 *
 *   页面  ──(本地 WS，PCM16 + 控制帧)──►  本中继  ──(OpenAI Realtime 兼容 WS)──►  ModelGo
 *
 * 现在能跑通的部分：起服务、握手、把页面的音频上送、把上游的音频/字幕下推、
 * 打断（response.cancel）。工具调用（dsh_task）只有骨架，见 qwen/README.md。
 *
 * 用法：QWEN_KEY=... node qwen/relay.mjs [--port 17862] [--model qwen3.8-omni-flash-realtime]
 */
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'

const DEFAULTS = {
  host: '127.0.0.1',
  port: 17862,
  upstream: 'wss://api.modelgo.ai/v1/realtime',
  model: 'qwen3.8-omni-flash-realtime',
  // 未验证：ModelGo 的 realtime 是否也走 /v1 前缀与 Bearer。实测后改这里。
  audioFormat: 'pcm16',
  sampleRate: 24000,
  instructions: [
    '你在跟用户实时语音对话，中文。',
    '短句、口语、不要念 Markdown 或代码。',
    '需要查证或动手的活，用 dsh_task 工具交给后台，不要自己编。',
  ].join(''),
}

const RECONNECT_LIMIT = 2

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}

const co = {
  upstream: arg('upstream', DEFAULTS.upstream),
  model: arg('model', DEFAULTS.model),
  port: Number(arg('port', DEFAULTS.port)),
  key: process.env.QWEN_KEY || process.env.DSH_SECRET_MODELGO_KEY || '',
}

if (!co.key) {
  console.error('QWEN_KEY 为空：把 ModelGo 的 key 放进环境变量再跑（不要写进仓库）。')
  process.exit(2)
}

/** 上游帧 → 页面帧。只翻译页面需要知道的那几类，其余原样透传方便调试。 */
function toPage(message) {
  switch (message.type) {
    case 'response.audio.delta':
      return { type: 'audio', data: message.delta }
    case 'response.audio_transcript.delta':
    case 'response.text.delta':
      return { type: 'caption', who: 'assistant', text: message.delta, partial: true }
    case 'response.audio_transcript.done':
    case 'response.text.done':
      return { type: 'caption', who: 'assistant', text: message.transcript || message.text || '', partial: false }
    case 'input_audio_buffer.speech_started':
    case 'input_audio_buffer.speech_stopped':
      return { type: 'vad', state: message.type.endsWith('started') ? 'speech' : 'silence' }
    case 'error':
      return { type: 'error', message: (message.error && message.error.message) || 'upstream error' }
    default:
      return { type: 'raw', message }
  }
}

function openUpstream(onOpen, onFrame, onClose) {
  const url = `${co.upstream}?model=${encodeURIComponent(co.model)}`
  const socket = new WebSocket(url, {
    headers: { authorization: `Bearer ${co.key}`, 'openai-beta': 'realtime=v1' },
  })
  socket.onopen = () => onOpen(socket)
  socket.onmessage = event => {
    try {
      onFrame(JSON.parse(event.data))
    } catch {
      /* 非 JSON 帧丢弃 */
    }
  }
  socket.onerror = event => onClose(event?.message || 'upstream error')
  socket.onclose = () => onClose('upstream closed')
  return socket
}

function send(socket, message) {
  try {
    socket?.send(JSON.stringify(message))
    return true
  } catch {
    return false
  }
}

const server = createServer((req, res) => {
  // 健康检查：能 curl 出模型名，说明中继活着、上游是哪个模型一目了然。
  if (req.url === '/qwen/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ ok: true, model: co.model, upstream: co.upstream, sampleRate: DEFAULTS.sampleRate }))
    return
  }
  res.writeHead(404).end()
})

// 浏览器是用 WebSocket 连上来的；没有 ws 依赖时明确报错，别让人猜。
let WebSocketServer
try {
  ({ WebSocketServer } = await import('ws'))
} catch {
  console.error('缺少 ws 依赖：这个分支的中继需要 `npm i ws`（ModelGo 侧仍用全局 WebSocket 客户端）。')
  process.exit(2)
}

const wss = new WebSocketServer({ server, path: '/qwen/live' })

wss.on('connection', page => {
  const callId = randomUUID().slice(0, 8)
  let upstream = null
  let closed = false

  const toPageSafe = payload => {
    if (!closed && page.readyState === 1) page.send(JSON.stringify(payload))
  }

  const connect = attempt => {
    upstream = openUpstream(
      socket => {
        console.log(`[${callId}] upstream open (${co.model})`)
        send(socket, {
          type: 'session.update',
          session: {
            modalities: ['audio', 'text'],
            instructions: DEFAULTS.instructions,
            input_audio_format: DEFAULTS.audioFormat,
            output_audio_format: DEFAULTS.audioFormat,
            input_audio_transcription: { model: 'whisper-1' },
            turn_detection: { type: 'server_vad' },
            tools: [{
              type: 'function',
              name: 'dsh_task',
              description: '把一个请求交给后台的 DSH 去做；结果会以文字回来。',
              parameters: {
                type: 'object',
                properties: { objective: { type: 'string', description: '要做什么' } },
                required: ['objective'],
              },
            }],
          },
        })
        toPageSafe({ type: 'ready', model: co.model })
      },
      message => {
        // 工具调用：先如实告诉页面「还没接上」，避免模型假装做完了。
        if (message.type === 'response.function_call_arguments.done') {
          toPageSafe({ type: 'note', text: '工具调用尚未接线（本分支待办）' })
          send(upstream, {
            type: 'conversation.item.create',
            item: {
              type: 'function_call_output',
              call_id: message.call_id,
              output: '暂时无法执行任务：客户端还在开发分支上。',
            },
          })
          send(upstream, { type: 'response.create' })
          return
        }
        toPageSafe(toPage(message))
      },
      reason => {
        if (closed) return
        console.log(`[${callId}] upstream closed: ${reason}`)
        if (attempt < RECONNECT_LIMIT) {
          toPageSafe({ type: 'note', text: `上游断开，正在重连（${attempt + 1}/${RECONNECT_LIMIT}）` })
          setTimeout(() => connect(attempt + 1), 600 * (attempt + 1))
          return
        }
        toPageSafe({ type: 'closed', reason })
      },
    )
  }

  connect(0)

  page.on('message', raw => {
    let frame = null
    try {
      frame = JSON.parse(raw.toString())
    } catch {
      return
    }
    if (frame.type === 'audio') {
      send(upstream, { type: 'input_audio_buffer.append', audio: frame.data })
      return
    }
    if (frame.type === 'cancel') {
      // 用户插话：停掉正在播的那句，并把上游正在生成的答复掐掉。
      send(upstream, { type: 'response.cancel' })
      return
    }
    if (frame.type === 'end') {
      closed = true
      try { upstream?.close() } catch {}
      page.close()
    }
  })

  page.on('close', () => {
    closed = true
    try { upstream?.close() } catch {}
    console.log(`[${callId}] page closed`)
  })
})

// 有 http 服务才有监听；WS 服务挂在同一个端口上。
server.listen(co.port, DEFAULTS.host, () => {
  console.log(`qwen relay listening on ws://${DEFAULTS.host}:${co.port}/qwen/live (model ${co.model})`)
  console.log(`health: http://${DEFAULTS.host}:${co.port}/qwen/health`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    try { wss.close() } catch {}
    server.close(() => process.exit(0))
  })
}
