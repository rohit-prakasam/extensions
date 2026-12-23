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

## Start here

This plan includes the accepted points from [recommanded.md](recommanded.md). If the two differ, follow this plan.

1. Set up the project and confirm that `npm run check` passes. See [Set up](#set-up).
2. Do the "Start now" items in order. They need no core change.
3. Use one branch and one pull request into `feat/v1` for each item:

```bash
git switch feat/v1 && git pull
git switch -c feat/E-01-user-takes-over
```

An item is finished when its "Done when" check is an automated test and the pipeline is green.

**Request text:** core 0.4.2 keeps emails, phone numbers, IDs and clearly worded names away from the AI. Unusual wording, such as a name in lower case, can still pass until the PII endpoint is connected. Use only fictional data in tests with a real model.

## Start now

| ID | Build | Main files | Done when |
|---|---|---|---|
| E-01 | **User takes over.** Pause when the user types or clicks on the task page. Continue only from the panel. | `lib/driver.ts`, `lib/session.ts` | Real input always wins. No agent input arrives after the pause. |
| E-02 | **Recovery.** If the panel or browser closes, show the task, its last safe step and any uncertain action. Offer to check the site first. | `lib/session.ts`, `App.tsx` | Closing at every step never repeats or hides an action. |
| E-03 | **Vault.** Lock after 15 idle minutes and on browser exit, change of passphrase, wrong-passphrase delay, upgrade from the current format. Refuse to save API keys as details. | `lib/vault.ts` | Stored data has no readable secret. An old vault opens after an update. |
| E-04 | **Clear cards.** Approval says what will happen, using only the task, site, button and field names. Payment card says "Pay yourself in the tab". Each "Your turn" reason has its own text. | `App.tsx` | No sentence comes from the page or the model. "I paid" is saved as "user says paid", never as verified. |
| E-05 | **Activity view.** Allowed, blocked and skipped steps in one list, with the log export. | `App.tsx` | The list matches the exported log and contains no values. |
| E-06 | **Light and dark theme.** Bright by default, dark when the system asks for it. | `style.css` | Text contrast meets WCAG AA in both. Keyboard focus is always visible. |
| E-07 | **Demo out of store builds.** Demo address, adapter and planner exist only in test builds. | `wxt.config.ts`, `lib/session.ts`, `ci.yml` | The pipeline fails if a store build contains any of them. |
| E-08 | **Test sites.** Fictional shop, booking form, app-style page, new tab, sign-in on another site, expired session, embedded payment page and drawn seat map. | `test/fixtures/` | Each site has one test. Class names and order change on every load. A mock model fails the test if it receives a planted value. |

## Start after the core release

| ID | Build | Needs | Done when |
|---|---|---|---|
| E-09 | **PII endpoint.** Settings, pairing, status in the panel and the client. | C-04 | See [PII endpoint in the extension](#pii-endpoint-in-the-extension). |
| E-10 | **New tabs.** Follow a tab that the task page opened. Ignore others. At most five. | C-03 | Scenarios 2, 6 and 14 continue in the new tab. A tab opened by another page is never touched. |
| E-11 | **Several sites and sign-in on another site.** Ask for each new site by name and reason. After sign-in, continue when the tab returns to an approved site. | C-03, C-08 | Scenario 14 works across two shops. Sign-in in the middle of a task leads to one submission, not two. |
| E-12 | **Choice cards.** Seats, slots, substitutes, extras and price changes. | C-03, C-07 | Works with keyboard and screen reader. The card shows the exact item and price. |
| E-13 | **Conversation.** Greetings and help are answered on the device. Unclear requests get a question. The user always confirms the task. | C-02, C-15 | "hi" never calls the model. The model can raise the risk of a task but never lower it. |
| E-14 | **Local model.** Ollama choice with a model list and setup help. | C-18 | A task runs with no cloud provider. Masking stays on. |
| E-15 | **Files.** Point the user to the page's file button. Record only the file name. | C-03 | Scenario 13 reaches the final review with a resume chosen by the user. |
| E-16 | **Mail and calendar.** Fill the web draft and stop before Send or Save. | C-02 | Scenarios 3 and 12 pass on the real sites with a tester's account. |
| E-17 | **Real page behavior.** Pages that ignore script input, strict page policies, slow pages and embedded frames. | C-05 | Each case ends in the right status. None ends in an endless wait. |
| E-18 | **Request blocking.** While a task runs, block page submissions to unapproved sites. Check first whether the browser permission it needs is acceptable. | E-11 | A test page cannot submit to another site during a task. Normal browsing is not affected. |

## Before release

| ID | Build | Done when |
|---|---|---|
| E-19 | **Other browsers.** Edge, Brave, Opera, Vivaldi, Firefox and Safari on macOS. Use the extension window where no side panel exists. | The full test passes in each browser that we list as supported. |
| E-20 | **Accessibility and language.** Keyboard, screen reader, 200% zoom and text ready for translation. | No critical accessibility defect is open. |
| E-21 | **Store release.** Listing, privacy text, permission reasons, signing and staged release. | A network recording shows only the site, the chosen provider and the paired PII service. |

## Decisions on the recommendations

| Recommendation | Decision |
|---|---|
| Change the core in `b-agent`, not inside the extension | Accepted. Ask for core items there. Do not wrap or copy core logic. |
| Separate repository or submodule | Separate repository. |
| Mask names and numbers in the request, hidden page text, covered buttons | Accepted. Confirmed by tests. Core items C-15 and C-16. |
| Drop the PII model | Changed. It is not bundled. It runs as the separate PII endpoint. Built-in rules always run first. |
| Loose matching of changed forms | Changed. Allowed when asking for details. Pressing "Next" needs an exact match. |
| Never fill passwords, and drop the old extension, portal scripts and sample payment code | Accepted. |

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
