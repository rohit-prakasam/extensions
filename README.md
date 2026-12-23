# extensions

Browser extension for the [b-agent](https://github.com/rohit-prakasam/b-agent) web agent. The product name is M&M (malware and masala).

You write a task and choose the AI model. The assistant prepares it, and you press the final button. Your key and saved details are encrypted on this device.

## Commands

```bash
npm ci
npm run check           # types, unit tests, Chrome and Firefox builds
npm run build:edge      # also build:opera, build:safari
npx playwright-core install chromium && npm run test:e2e
```

Load `.output/chrome-mv3` as an unpacked extension. For the demo, run `npm run portal` in `b-agent`, open the assistant and choose **Try the demo without a model key**.

## Design

- The task runs in the assistant panel. Closing the panel stops it. An action that may have been sent is never sent again.
- The background script only opens the panel. Pages cannot send messages to the extension.
- Access is granted one site at a time. There is no debugger, cookie, history or all-sites permission.
- `vendor/` holds the exact core release. `package-lock.json` records its checksum, so `npm ci` rejects a changed file.

## Status

Tested automatically in Chromium. Edge, Opera, Firefox and Safari need a manual check before release. The Firefox ID is a development value.

The production plan and open work are in [PLAN.md](PLAN.md).

The full technical document for all three projects is [word_for_presention.md](https://github.com/rohit-prakasam/b-agent/blob/feat/v1/word_for_presention.md).
