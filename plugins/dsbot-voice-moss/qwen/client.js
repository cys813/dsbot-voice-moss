/**
 * Qwen Real-Time client — 开发分支 feat/qwen-realtime。
 *
 * 与主干（MOSS）的区别：没有 iframe、没有 MOSS 协议。页面自己采麦克风、
 * 自己播音频、自己判断插话，只跟本地中继说一种方言：
 *
 *   出：{type:'audio', data:<base64 pcm16>} / {type:'cancel'} / {type:'end'}
 *   入：{type:'ready'} / {type:'audio'} / {type:'caption'} / {type:'vad'} / {type:'error'}
 *
 * 还没接上的：工具调用回填（见 qwen/README.md），以及真机上 24 kHz 采集的实测。
 */
import { mountStage } from '../stage.js'

const SAMPLE_RATE = 24000

export async function mountQwenCall({ relayUrl, onClose }) {
  const stage = mountStage()
  const ws = new WebSocket(relayUrl)
  const audio = new AudioContext({ sampleRate: SAMPLE_RATE })
  const playhead = { at: 0, sources: [] }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
  })

  let speaking = false
  ws.onopen = () => stage.note('已连上中继，等待上游')
  ws.onerror = () => stage.note('中继没连上：确认 qwen/relay.mjs 在跑')

  ws.onmessage = event => {
    let frame = null
    try {
      frame = JSON.parse(event.data)
    } catch {
      return
    }
    if (frame.type === 'ready') stage.note(`模型就绪：${frame.model}`)
    else if (frame.type === 'audio') enqueue(frame.data)
    else if (frame.type === 'caption') stage.caption(frame.text, frame.partial)
    else if (frame.type === 'vad') stage.phase(frame.state === 'speech' ? 'speaking' : 'live')
    else if (frame.type === 'note') stage.note(frame.text)
    else if (frame.type === 'error') stage.note(frame.message)
    else if (frame.type === 'closed') stop()
  }

  /** 播放 PCM16 base64：按到达顺序排进同一个 AudioContext 时间轴。 */
  function enqueue(base64) {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
    const samples = new Float32Array(bytes.length / 2)
    const view = new DataView(bytes.buffer)
    for (let i = 0; i < samples.length; i += 1) samples[i] = view.getInt16(i * 2, true) / 32768
    const buffer = audio.createBuffer(1, samples.length, SAMPLE_RATE)
    buffer.copyToChannel(samples, 0)
    const source = audio.createBufferSource()
    source.buffer = buffer
    source.connect(audio.destination)
    playhead.at = Math.max(playhead.at, audio.currentTime)
    source.start(playhead.at)
    playhead.at += buffer.duration
    playhead.sources.push(source)
    stage.phase('speaking')
  }

  /** 插话：清空还没播的音频，并让上游掐掉正在生成的答复。 */
  function interrupt() {
    for (const source of playhead.sources) {
      try { source.stop() } catch {}
    }
    playhead.sources = []
    playhead.at = audio.currentTime
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'cancel' }))
  }

  // 采集：ScriptProcessor 是最保守的选择（WebView 普遍可用），换成 AudioWorklet 是后续优化。
  const source = audio.createMediaStreamSource(stream)
  const processor = audio.createScriptProcessor(4096, 1, 1)
  processor.onaudioprocess = event => {
    const input = event.inputBuffer.getChannelData(0)
    let peak = 0
    for (let i = 0; i < input.length; i += 1) peak = Math.max(peak, Math.abs(input[i]))
    // 最简单的能量门限做插话判定；阈值要真机调。
    if (peak > 0.12 && !speaking) {
      speaking = true
      stage.phase('speaking')
      interrupt()
    } else if (peak < 0.03 && speaking) {
      speaking = false
    }
    if (ws.readyState !== 1) return
    ws.send(JSON.stringify({ type: 'audio', data: toPcm16Base64(input) }))
  }
  source.connect(processor)
  processor.connect(audio.destination)

  function stop() {
    try { processor.disconnect() } catch {}
    try { source.disconnect() } catch {}
    for (const track of stream.getTracks()) track.stop()
    try { ws.close() } catch {}
    try { audio.close() } catch {}
    stage.destroy()
    onClose?.()
  }

  stage.onEnd(stop)
  return { stop }
}

function toPcm16Base64(samples) {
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
