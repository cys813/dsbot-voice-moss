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
 * `webServer` is reached through `ctx.inject` rather than `ctx.webServer`:
 * Cordis refuses to hand a service to a plugin that did not declare it, and a
 * non-web profile simply never runs this branch instead of failing to activate.
 */

export const name = 'dsbot-voice-moss'

const STATUS_PATH = '/voice-moss/status'

const STATUS_BODY = JSON.stringify({
  plugin: 'dsbot-voice-moss',
  version: '0.1.0',
  slot: 'conversation.input.right',
  slotId: 'moss-voice',
  engine: 'dsh-moss-live',
  engineEndpoint: '/speech/call/open',
})

export function apply(ctx) {
  ctx.logger?.info?.('dsbot-voice-moss: client button registered (engine: dsh-moss-live)')

  ctx.inject(['webServer'], (scope) => {
    scope.effect(() => scope.webServer.register({
      kind: 'exact',
      path: STATUS_PATH,
      handler: (req, res) => {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(STATUS_BODY)
      },
    }))
  })
}
