/**
 * Qwen Real-Time relay — host half (branch feat/qwen-realtime)。
 *
 * 2026-12-24 实测通过（同一把 ModelGo key）：
 *   wss://api.modelgo.ai/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime
 *   101 → session.created → session.updated → 文本一轮 → response.done
 * 注意：文档写的是 api.modelgo.com，但 DSH 这把 key 只认 api.modelgo.ai；
 * 两边 key 空间不同，换 host 会 401 api_key_not_found。
 *
 * 页面不直接连上游：key 留在这里，页面只说一种方言。
 *   页面 ──(本地 WS：PCM16 16k + 控制帧)──► 本中继 ──(Qwen-Omni-Realtime)──► ModelGo
 *
 * 依赖 ws：`npm i ws`（端侧 profile 的 node_modules 里已有同名包，安装后可直接解析）。
 * 用法：QWEN_KEY=... node qwen/relay.mjs [--port 17862]
 */
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { WebSocket, WebSocketServer } from 'ws'

const DEFAULTS = {
  host: '127.0.0.1',
  port: 17862,
  upstream: 'wss://api.modelgo.ai/api-ws/v1/realtime',
  model: 'qwen3.8-omni-flash-realtime',
  inRate: 16000, // 上行：16 kHz / 16-bit LE / 单声道（上游要求）
  outRate: 24000, // 下行：24 kHz / 16-bit LE / 单声道
  instructions: '你在跟用户实时语音对话，中文，短句口语，不要念 Markdown 或代码。需要查证或动手的活交给 dsh_task。',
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

/** 上游事件 → 页面帧。页面只关心音频、字幕、VAD、错误。 */
function toPage(message) {
  switch (message.type) {
    case 'session.created':
    case 'session.updated':
      return { type: 'ready', model: co.model, phase: message.type }
    case 'response.audio.delta':
      return { type: 'audio', data: message.delta }
    case 'response.audio_transcript.delta':
    case 'response.text.delta':
      return { type: 'caption', who: 'assistant', text: message.delta, partial: true }
    case 'response.audio_transcript.done':
    case 'response.text.done':
      return { type: 'caption', who: 'assistant', text: message.transcript || message.text || '', partial: false }
    case 'input_audio_buffer.speech_started':
      return { type: 'vad', state: 'speech' }
    case 'input_audio_buffer.speech_stopped':
      return { type: 'vad', state: 'silence' }
    case 'response.done':
      return { type: 'done', usage: message.response?.usage || null }
    case 'error':
      return { type: 'error', message: message.error?.message || 'upstream error' }
    default:
      return null
  }
}

const server = createServer((req, res) => {
  if (req.url === '/qwen/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify({
      ok: true,
      model: co.model,
      upstream: co.upstream,
      input: { rate: DEFAULTS.inRate, format: 'pcm16' },
      output: { rate: DEFAULTS.outRate, format: 'pcm16' },
    }))
    return
  }
  res.writeHead(404).end()
})

const wss = new WebSocketServer({ server, path: '/qwen/live' })

wss.on('connection', page => {
  const callId = randomUUID().slice(0, 8)
  let upstream = null
  let closed = false

  const toPageSafe = payload => {
    if (closed || !payload || page.readyState !== WebSocket.OPEN) return
    page.send(JSON.stringify(payload))
  }

  const send = (socket, message) => {
    try {
      if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
      return true
    } catch {
      return false
    }
  }

  const connect = attempt => {
    const url = `${co.upstream}?model=${encodeURIComponent(co.model)}`
    upstream = new WebSocket(url, {
      headers: { authorization: `Bearer ${co.key}`, 'x-request-id': `dsh-${callId}` },
    })

    upstream.on('open', () => {
      console.log(`[${callId}] upstream open (${co.model})`)
      send(upstream, {
        type: 'session.update',
        session: {
          modalities: ['text', 'audio'],
          instructions: DEFAULTS.instructions,
          turn_detection: { type: 'server_vad' },
          audio: {
            input: { format: { type: 'pcm', sample_rate: DEFAULTS.inRate } },
            output: { format: { type: 'pcm', sample_rate: DEFAULTS.outRate } },
          },
          tools: [{
            type: 'function',
            name: 'dsh_task',
            description: '把一个请求交给后台的 DSH 去做；结果以文字回来。',
            parameters: {
              type: 'object',
              properties: { objective: { type: 'string', description: '要做什么' } },
              required: ['objective'],
            },
          }],
        },
      })
    })

    upstream.on('message', raw => {
      let message = null
      try {
        message = JSON.parse(raw.toString())
      } catch {
        return
      }
      // 工具调用尚未接线：先如实回复，别让模型假装做完。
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
    })

    upstream.on('error', error => console.log(`[${callId}] upstream error: ${error.message}`))
    upstream.on('close', () => {
      if (closed) return
      console.log(`[${callId}] upstream closed`)
      if (attempt < RECONNECT_LIMIT) {
        toPageSafe({ type: 'note', text: `上游断开，正在重连（${attempt + 1}/${RECONNECT_LIMIT}）` })
        setTimeout(() => connect(attempt + 1), 600 * (attempt + 1))
        return
      }
      toPageSafe({ type: 'closed', reason: 'upstream closed' })
    })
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

server.listen(co.port, DEFAULTS.host, () => {
  console.log(`qwen relay on ws://${DEFAULTS.host}:${co.port}/qwen/live (model ${co.model})`)
  console.log(`health: http://${DEFAULTS.host}:${co.port}/qwen/health`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    try { wss.close() } catch {}
    server.close(() => process.exit(0))
  })
}
