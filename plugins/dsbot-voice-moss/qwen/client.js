/**
 * Qwen Real-Time client — branch feat/qwen-realtime。
 *
 * 与主干（MOSS）的区别：没有 iframe、没有 MOSS 协议。页面自己采 16 kHz、
 * 自己播 24 kHz、按服务端 VAD 打断，只跟本地中继说一种方言：
 *
 *   出：{type:'audio', data:<base64 pcm16 16k>} / {type:'cancel'} / {type:'end'}
 *   入：{type:'ready'} / {type:'audio'(pcm16 24k)} / {type:'caption'} / {type:'vad'} / {type:'done'} / {type:'note'} / {type:'error'}
 *
 * 2026-12-24 已验证：上游握手、session.update、一轮文本+音频回复（qwen3.8-omni-flash-realtime）。
 * 未验证：真机麦克风采集、播放打断手感、工具调用回填。
 */
import { mountStage } from '../stage.js'

export const IN_RATE = 16000
export const OUT_RATE = 24000

export async function mountQwenCall({ relayUrl, onClose, bots = ['你'] }) {
  const stage = mountStage({ bots })
  const ws = new WebSocket(relayUrl)
  const input = new AudioContext({ sampleRate: IN_RATE })
  const output = new AudioContext({ sampleRate: OUT_RATE })
  const queue = { at: 0, sources: [] }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
  })

  ws.onopen = () => stage.note('已连上中继，等待上游')
  ws.onerror = () => stage.note('中继没连上：确认 qwen/relay.mjs 在跑')
  ws.onmessage = event => {
    let frame = null
    try {
      frame = JSON.parse(event.data)
    } catch {
      return
    }
    switch (frame.type) {
      case 'ready': stage.note(`模型就绪：${frame.model}`); break
      case 'audio': play(frame.data); break
      case 'caption': stage.caption(frame.text, frame.partial); break
      case 'vad':
        if (frame.state === 'speech') interrupt()
        stage.phase(frame.state === 'speech' ? 'listening' : 'live')
        break
      case 'done': stage.phase('live'); break
      case 'note': stage.note(frame.text); break
      case 'error': stage.note(frame.message); break
      case 'closed': stop(); break
      default: break
    }
  }

  /** 播一段 PCM16 24k：按到达顺序排进同一条时间轴，避免叠音。 */
  function play(base64) {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
    const view = new DataView(bytes.buffer)
    const samples = new Float32Array(bytes.length / 2)
    for (let i = 0; i < samples.length; i += 1) samples[i] = view.getInt16(i * 2, true) / 32768
    const buffer = output.createBuffer(1, samples.length, OUT_RATE)
    buffer.copyToChannel(samples, 0)
    const source = output.createBufferSource()
    source.buffer = buffer
    source.connect(output.destination)
    queue.at = Math.max(queue.at, output.currentTime)
    source.start(queue.at)
    queue.at += buffer.duration
    queue.sources.push(source)
    stage.phase('speaking')
  }

  /** 插话：立刻掐掉还没播完的回复，并让上游取消这一轮。 */
  function interrupt() {
    for (const source of queue.sources) {
      try { source.stop() } catch {}
    }
    queue.sources = []
    queue.at = output.currentTime
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'cancel' }))
  }

  // 采集：ScriptProcessor 最保守（WebView 普遍可用），换 AudioWorklet 是后续优化。
  const source = input.createMediaStreamSource(stream)
  const processor = input.createScriptProcessor(2048, 1, 1)
  processor.onaudioprocess = event => {
    if (ws.readyState !== 1) return
    ws.send(JSON.stringify({ type: 'audio', data: pcm16Base64(event.inputBuffer.getChannelData(0)) }))
  }
  source.connect(processor)
  processor.connect(input.destination)

  function stop() {
    try { processor.disconnect() } catch {}
    try { source.disconnect() } catch {}
    for (const track of stream.getTracks()) track.stop()
    try { ws.close() } catch {}
    try { input.close() } catch {}
    try { output.close() } catch {}
    stage.destroy()
    onClose?.()
  }

  stage.onEnd(stop)
  return { stop }
}

function pcm16Base64(samples) {
  const out = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.max(-1, Math.min(1, samples[i]))
    out[i] = value < 0 ? value * 0x8000 : value * 0x7fff
  }
  const bytes = new Uint8Array(out.buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}
