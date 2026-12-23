/**
 * dsbot-voice-moss — host half.
 *
 * This plugin owns no audio pipeline and holds no key. The MOSS-Live relay
 * (WebSocket to api.mosi.cn, tool bridging, call records) lives in
 * `dsh-moss-live`, which exposes `POST /speech/call/open?embed=1&session=…`.
 * The client half only takes over the composer slot and embeds that call page.
 *
 * The host half exists for two reasons: a bundle needs a row to mount, and a
 * tiny status endpoint that can be curled after a restart to prove the plugin
 * actually loaded (a disabled or crashed bundle is otherwise indistinguishable
 * from "the button just doesn't show").
 *
 * `webServer` is declared as an optional inject: Cordis refuses to hand a
 * service to a plugin that did not declare it (touching `ctx.webServer` without
 * that declaration throws at activation), and marking it optional keeps this
 * row mountable in profiles that have no web surface.
 */

export const name = 'dsbot-voice-moss'

export const inject = { webServer: { required: false } }

const STATUS_PATH = '/voice-moss/status'

const STATUS_BODY = JSON.stringify({
  plugin: 'dsbot-voice-moss',
  version: '0.1.2',
  slot: 'conversation.input.right',
  slotId: 'moss-voice',
  engine: 'dsh-moss-live',
  engineEndpoint: '/speech/call/open',
})

export function apply(ctx) {
  ctx.logger?.info?.('dsbot-voice-moss: client button registered (engine: dsh-moss-live)')

  if (!ctx.webServer?.register) return

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: STATUS_PATH,
    handler: (req, res) => {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(STATUS_BODY)
    },
  }))
}
