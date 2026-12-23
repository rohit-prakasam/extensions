# Production plan: browser extension

Work list for the extension developer. Read [Part 1 of the core plan](https://github.com/rohit-prakasam/b-agent/blob/feat/v1/PLAN.md) first. It holds the safety rules, the 18 scenarios, the PII endpoint contract, the interfaces and the way of working.

## Where the code stands

| Works in the automated Chromium test | Not done |
|---|---|
| Approve, refuse and user-press tasks | Any real website |
| Nine-page form: page by page first, all at once later | PII endpoint |
| Encrypted vault, history, learned forms and action log | New tabs opened by a site |
| Access granted one site at a time | More than one site in a task |
| | Continuing a task after the panel closes |
| | File choice, and pausing when the user types on the page |
| | Edge, Opera, Firefox and Safari runs |

All of this was tested on our demo portal only.

## Work

| ID | Build | Needs | Done when |
|---|---|---|---|
| E-01 | **New tabs.** Follow a tab that the task page opened. Ignore others. At most five task tabs. | C-03 | Scenarios 2, 6 and 14 continue in the new tab. A tab opened by another page is never touched. |
| E-02 | **PII endpoint.** Settings, pairing, status in the panel and the client for the service on this computer. | C-04 | See [PII endpoint in the extension](#pii-endpoint-in-the-extension). |
| E-03 | **User takes over.** Pause when the user types or clicks on the task page. Continue only from the panel. | None | Real input always wins. No agent input arrives after the pause. |
| E-04 | **Recovery.** If the panel or browser closes, show the task, its last safe step and any uncertain action. Offer to check the site first. | None | Closing at every step never repeats or hides an action. |
| E-05 | **Several sites.** Ask for each new site with its name and reason. | C-03, C-08 | Scenario 14 works across two shops. Refusing one site skips only that site. |
| E-06 | **Choice cards.** Seats, slots, substitutes, extras and price changes. | C-03, C-07 | Works with keyboard and screen reader. The card shows the exact item and price. |
| E-07 | **Files.** Point the user to the page's file button. Record only the file name, on this device. | C-03 | Scenario 13 reaches the final review with a resume chosen by the user. |
| E-08 | **Mail and calendar.** Fill the web draft and stop before Send or Save. | C-02 | Scenarios 3 and 12 pass on the real sites with a tester's account. |
| E-09 | **Real page behavior.** Test pages that ignore script input, strict page policies, slow pages and embedded frames. Hand over with a clear reason. | C-05 | Each case ends in the right status. None ends in an endless wait. |
| E-10 | **Vault.** Lock after 15 idle minutes and on browser exit, change of passphrase, wrong-passphrase delay, and upgrade from the current format. | None | Stored data has no readable secret. An old vault opens after an update. |
| E-11 | **Other browsers.** Edge, Brave, Opera, Vivaldi, Firefox and Safari on macOS. Use the extension window where no side panel exists. | E-01 to E-06 | The full test passes in each browser that we list as supported. |
| E-12 | **Accessibility and language.** Keyboard, screen reader, 200% zoom and text ready for translation. | E-06 | No critical accessibility defect is open. |
| E-13 | **Store release.** Remove demo code from store builds. Add listing, privacy text, permission reasons, signing and staged release. | All above | The store package has no demo code. A network recording shows only the site, the chosen provider and the paired PII service. |

Start with E-03, E-04 and E-10. They do not wait for the core. Begin E-01 and E-02 when core 0.5 is released.

## PII endpoint in the extension

Every text for the model goes through `POST /v1/mask` first. The core decides when to call it. The extension supplies the connection.

- The address is `127.0.0.1` with a port chosen in settings. No other host is accepted.
- The user pairs it once with the token shown by the service, sent as `X-PII-Guard-Token`. The token is stored in the vault.
- Ask for the browser's permission for the local address only when the user turns the service on.
- Another local program could take the port. The service must prove that it knows the token before any text is sent.
- Never call `/v1/resolve`, and never send a vault value to the service.
- The panel shows one of three states: on, starting, or off with strict mode.
- When the service is missing or fails, the task continues in strict mode. No unchecked text is sent.

Done when a test kills the service at each step of a task, and a recording of model requests contains no planted name, phone number, address or ID.

## Scenarios to prove in the extension

Required: 1, 3, 7, 12, 14, 15 and 18. Best effort: the others. Use the pass rule in the core plan. Record browser, version, date, end status and reason for each run.

## Set up

```bash
git clone -b feat/v1 https://github.com/rohit-prakasam/extensions.git
cd extensions && npm ci
npm run check
npx playwright-core install chromium && npm run test:e2e
```

Load `.output/chrome-mv3` as an unpacked extension. Read `lib/session.ts`, `lib/driver.ts` and `lib/vault.ts` first. Do not edit `vendor/`. Ask for core changes in `b-agent`.
