# Recommendations: Merging Safe Web Interactive Agent Work into `extensions/`

**Date:** 23 December 2026
**Scope:** Which features from the Python backend and old `extension/` should be combined into `extensions/` (M&M, built on `@b-agent/core`), what to drop, the remaining gaps, and a phased implementation plan. No code has been changed yet.

---

## The main finding first

`extensions/` is a thin WXT/React shell, about 500 lines. Almost all of the agent logic is in `vendor/b-agent-core-0.4.0.tgz`: the engine, policy, page reader, injection filter, redaction, journal and model adapters. That package contains only compiled `dist/` output, and its README says the apps "install a packed release … and never edit it." So the first decision is where the changes go:

- **Option A (recommended):** make the core changes in the `b-agent` repo, release 0.5.0 and re-vendor it. Phase 1 below has to be done this way.
- **Option B (if you can't change `b-agent`):** wrap the core's interfaces (`Planner`, `UserPort`, `Driver`, `Journal`) inside `extensions/lib/`. That covers about 60% of the plan. The generic operations and the page-reader hardening can't be done properly this way.

Also, `extensions/` has its own `.git` and shows as untracked in this repo. Decide whether it becomes a submodule or stays a separate repo before any work starts.

The core is already stronger than the Python code in most places. It has a fail-closed `assertClean`, the `buildSafeView`/`plannerInput` gate, a policy module where the model can't grant permission, a write-ahead journal with no repeat after an unknown outcome, user-pressed buttons for unverified forms, and an encrypted vault (PBKDF2 600k + AES-GCM). **Merge only what fills real gaps.**

---

## 1. Recommendations

### Merge (highest value)

| Feature from our work | Gap it fills in `extensions/` | Where |
|---|---|---|
| **Pre-LLM PII tokenization** (`local_vault.py` Layer 1: "my name is", DOB, address, IFSC, UPI, bank account, Aadhaar → reversible tokens) | `userPrompt()` sends `goal.resource` to the model **without redaction**, and `assertClean` checks only the page view, not the whole prompt. `paramsOf()` only picks up `key: value` text, so "book for Asha Kumar, 98765…" reaches the LLM as written. | core `goals`/`redact`, or an ext Planner wrapper |
| **Conversational intent routing** (`classify_prompt` idea) | `parseRequest` uses a fixed regex list. "hi" returns "What should happen with 'hi'?", and "send an email" or "create a meeting" match nothing. | ext `lib/intent/` + core goals |
| **Local Ollama support** | Only works today through the generic "compatible" provider, with no JSON schema (`response_format` is sent only to OpenAI/Groq), no model list and no setup help. | core `llm/adapters`, ext ModelScreen |
| **Extra hidden-DOM checks** (Python's list includes `aria-hidden`) | `aria-hidden="true"`/`inert` text that is still visible goes to `texts`. The `HIDDEN_LABEL` attribute scan is dead code (the value is "true", under 24 characters). Text clipped by an `overflow:hidden; max-height:0` ancestor counts as visible. | core `page-reader` |
| **Stronger clickjacking check** (old extension's `elementFromPoint` idea, extended) | `reachable()` tests one centre point. `elementFromPoint` skips `pointer-events:none` elements, so a decoy label laid over a real button gets through. | core `page-reader` |
| **Bright, minimal UI** (`demo_chatbot_ui.py` tokens `#f8fafc`/`#fff`/`#2563eb` and the ok/warn/danger soft colours) | The current UI is dark only. | ext `style.css` |
| **Plain-language impact text** (`explain_high_risk_action` idea, made generic) | The approval card shows Task/Site/Button/Item but not what will happen. | ext `App.tsx` |
| **Payment handoff card** | `AT_PAYMENT` currently ends as a plain result card. | ext |
| **Network write guard** (`universal_browser._install_network_guard` idea) | The core admits it can't see script-only submits. A per-tab `declarativeNetRequest` session rule can block POST navigations to unapproved origins while a task runs. | ext (optional, P2) |

### Drop

- `ps11_agent.py`, `crawl_portal_inventory.py`, `portal_inventory*`, `practice_*`, `ps11_complete_portal_details*`, `test_agent_suite.py`. These are portal-specific.
- `autonomous_agent.py` `DynamicGrant` verb lists and the `/r/` run-prefix logic. The core's policy/effects replace them.
- `demo_chatbot_ui.py` (HTTP server on :5050) and the old `extension/`. It uses `<all_urls>` and `tabs`, sends page data to a local server, and writes `data-agent-ref` attributes into the page DOM, where the page can read and tamper with them.
- `universal_browser.py` (Playwright is not usable inside an extension).
- `local_vault.py` Layer 2 (Presidio and the 278M ONNX model). Too heavy for an extension; revisit later with a small in-browser model if needed.
- The fake `PAYMENT_QR_SVG`. A placeholder QR in a payment flow misleads users.
- The keyword fallbacks in `classify_prompt` ("course", "fee", "leave").
- **Password autofill from the vault.** Keep the current design: the user signs in, and `perform()` refuses password fields. Having the agent fill passwords would let a lookalike login form collect them. If needed, rely on the browser's own password manager.
- `generate_*ppt.py` and the decks. Not product code.

---

## 2. Gap analysis: what else `extensions/` needs to be generic

1. **The core still has student-portal code.** The `Operation` enum includes `REGISTER_COURSE`, `DROP_COURSE`, `PAY_FEE` and `SUBMIT_LEAVE`. The `CODE` course-code regex sits in both `goals` and `bindEvidence`. `prerequisites()` reads only seats/prereq/clash. There is `ProfileName "ps11"`, plus `demoPortalAdapter` and `scriptedPlanner` shipped in production exports. The extension also hard-codes `DEMO_ORIGIN` with an exemption for `127.0.0.1:4173`.
2. **Logout or SSO in the middle of a task.** Sign-in on the same origin is handled (a visible password field leads to `takeOver`). A redirect to a different origin, such as `accounts.google.com`, throws `LEFT_APPROVED_SITE` and the task ends. "Session expired" pages without a password field are not detected.
3. **New tabs.** `TabDriver` is bound to one `tabId`. Product and booking pages that open a new tab lose the task (difficulties report §5).
4. **Multi-origin flows.** `origins` is fixed to one origin. A checkout on `pay.example.com` stops the task, and there is no way to add an origin mid-run with consent.
5. **Remembered forms after a layout change.** `locate()` needs an exact path and the exact set of field names. Any change silently drops back to asking page by page. That is safe but annoying, and nothing tells the user why.
6. **Audit log.** It holds names and codes without values, which is good. It does not chain hashes, has no `model_call` records (model, tokens, prompt hash), does not count redactions or withheld sentences, and has no readable report. Blocked or skipped proposals appear as `decision` events, but nothing lists them in one place.
7. **Asking once.** The core asks once only from the second run of a known form. The first run asks page by page, and anything the user already gave in the request is not used to fill fields in advance.
8. **Unsupported content** (canvas, iframes, closed shadow roots). It is already reported as "not readable". It needs a clear handoff card instead of the task stalling.

---

## 3. Implementation plan

Each item is tagged **[core]** (done in `b-agent`, then re-vendored) or **[ext]** (in `extensions/`).

### Phase 0: Baseline and decisions (½ day)
1. Record a baseline: `npm ci && npm run check && npm run test:e2e` in `extensions/`.
2. Settle the repo layout (submodule vs. separate repo) and whether you have write access to `b-agent`. Choose Option A or B.
3. Write `extensions/docs/SECURITY_MODEL.md`. It lists the trust boundaries: page = untrusted, model = proposes only, policy = decides, user = approves or presses. It also lists what never leaves the device.

### Phase 1: Make the core generic **[core]**
1. `src/core/types.ts`: replace the operations with generic verbs: `READ`, `DOWNLOAD`, `SELECT_ITEM`, `SUBMIT_FORM`, `UPDATE_SETTINGS`, `SEND_MESSAGE`, `REMOVE_ITEM` (destructive), `REACH_PAYMENT`. Remove `PAY_FEE` from the general profile entirely, since payment is always a user handoff. Remove `ProfileName "ps11"`.
2. `src/core/effects.ts`: rebuild `MATCH` for the new verbs. Replace the `CODE` regex in `bindEvidence` with `mentions(record, resource)`, and add an "identifier-shaped heading" check that is not tied to course codes. Make `prerequisites()` generic: read `availab|in stock|sold out|full|closed|unavailable` from records.
3. `src/core/goals.ts`: keep the deterministic parser as an offline fallback and as a lower bound on risk. Remove the course-specific branches.
4. `src/index.ts` and `package.json` exports: move `demoPortalAdapter`, `scriptedPlanner` and the demo portal to a separate `@b-agent/core/testing` entry point.
5. Release 0.5.0 and update `vendor/` and `package-lock.json`.

### Phase 2: Keep personal data out of the model **[core+ext]**
1. **[core]** `src/core/redact.ts`: port the `local_vault.py` Layer 1 recognisers (name phrases, DOB, address, IFSC, UPI, bank account, Aadhaar) as a `tokenize(text) → {text, values}` function. Values become `goal.params` and are referred to only as `goal.<name>`. This matches the existing "a literal value cannot be expressed" design.
2. **[core]** `src/llm/adapters.ts`: run `assertClean(fullUserPrompt, known)` just before `fetch`, and fail closed. Tokenize `goal.resource` in `userPrompt()` and map the token back in the proposal before `decide()`.
   - With Option B, do steps 1–2 in `extensions/lib/safe-planner.ts`, which wraps `createPlanner`.
3. **[ext]** `lib/vault.ts`: add an optional per-detail list of allowed sites ("always share my email with example.com"). The default stays "ask each run".
4. **[ext]** `App.tsx` `Details`: keep the existing password/OTP/card blocklist. Add a key-name check so API keys can't be saved as details.

### Phase 3: Page safety **[core]**
1. `src/page-reader/index.ts` `unreadable()`/`visible()`: treat text inside `[aria-hidden=true]`, `[inert]`, `[hidden]` and closed `<details>` as hidden. Also treat text whose rect lies outside an ancestor's `overflow:hidden/clip` box, and `content-visibility:hidden`, as hidden. Remove the dead `HIDDEN_LABEL` entry.
2. `reachable()`: test five points (centre plus four inset corners) with `elementsFromPoint`. Block if any visible element that is not an ancestor or descendant is drawn above the control, **including ones with `pointer-events:none`**. Require the control's rect to stay the same over 2 animation frames before `click()`.
3. Leave `armPress` as it is. It already counts only trusted clicks on the element itself.
4. **[ext, P2]** `lib/netguard.ts`: while a task runs, add a `declarativeNetRequest` session rule scoped to the tab that blocks `main_frame`/`sub_frame` POSTs to origins that aren't approved. This needs the `declarativeNetRequestWithHostAccess` permission in `wxt.config.ts`.

### Phase 4: AI, conversation and Ollama **[ext+core]**
1. **[ext]** New `lib/intent/router.ts`:
   - Greetings, "help" and "what can you do" get a local reply, with no model call.
   - Everything else goes to `tokenize()` first. The model then returns a typed `{goals:[{verb, resource, params}], questions:[]}` using JSON schema.
   - The result is checked against the generic verbs. Its risk is `max(regex risk, model risk)`, so the model can never lower it.
   - The user always confirms the existing "I will do only this" card.
2. **[core]** `src/llm/adapters.ts`: add an `ollama` provider. Default base `http://localhost:11434`, `/api/chat` with `format: PROPOSAL_JSON_SCHEMA`, `stream:false`, and no API key. Add `listModels()` via `/api/tags`.
3. **[ext]** `ModelScreen` in `App.tsx`:
   - Add an Ollama preset with a model drop-down.
   - Add a hint for a CORS 403 ("set `OLLAMA_ORIGINS` to include `chrome-extension://*`"). Recent Ollama versions may already allow extension origins; check this.
   - Show a "Runs on this device" badge for local models, while keeping the same redaction.
4. **[core]** Ask once on the first run: before asking page by page, fill fields from `goal.params` and saved details by `fieldName()`. Ask only for fields that are still missing, and group the questions in one card per page.

### Phase 5: UI **[ext]**
1. `style.css`: bright, minimal colour tokens from `demo_chatbot_ui.py`, plus a `prefers-color-scheme: dark` variant. Check WCAG AA contrast and keep the focus outline.
2. `App.tsx` `Action`: add a "What will happen" sentence. Build it only from trusted fields (verb, site host, button label, item, list of field names), never from model text. Add a "Can't be undone by the assistant" line for consequential effects. Add a red border plus the reason when `L3` or quarantined.
3. New `PaymentHandoff` card for `AT_PAYMENT`: site host, amount if a record shows one, "Complete payment yourself in the tab", and **I paid / I didn't pay**. Record the answer through `journal.transition`, as `History.resolve` already does.
4. `TakeOver` card: give each reason its own text (login, OTP, CAPTCHA, SSO on another site, unreadable canvas/iframe). Always "Resume", and never auto-continue.
5. New live "Activity" panel: a timeline of allowed, blocked and skipped actions taken from journal events, and an "Export log" button.
6. Gate demo mode behind `import.meta.env.WXT_DEMO`, so the store build ships no demo origin, adapter or scripted planner.

### Phase 6: Recovery **[ext+core]**
1. **[ext]** `lib/session.ts`: catch `Stopped("LEFT_APPROVED_SITE")`. If the new page shows login signals or the user confirms it is a sign-in, show the SSO takeover. When the tab is back on an approved origin, call `engine.run(runId)` again to resume. The journal prevents repeated writes.
2. **[core]** `PageSignals`: add `sessionExpired`, based on a login-like path, "session expired / signed out" headings, or the password field appearing after it was absent earlier in the run.
3. **[ext]** `lib/driver.ts`: listen for `tabs.onCreated` where `openerTabId === tabId` and the new tab is on an approved origin. Ask the user once, then switch the bound tab.
4. **[ext]** Add an origin mid-run: an "Allow sub.example.com for this task" card. `permissions.request` runs from that click, then the run record's `origins` is extended. **[core]** For this, `run.origins` must be updatable through the journal.
5. **[core]** `knowledge.locate()`: fuzzy matching (Jaccard ≥ 0.8 on field names and the same path shape). Log `catalog_stale` when nothing matches and show "This site changed since last time".

### Phase 7: Audit log **[core+ext]**
1. **[core]** `journal`: each event stores `prev_hash` and `hash` (SHA-256 over the canonical JSON). Add `model_call` events {provider, model, tokens, prompt_sha256, redactions, withheld_count}, and give `decision` events one consistent shape {verdict, reason, control_kind, label_hash}.
2. **[ext]** History: "Verify log" recomputes the chain. Export both JSONL and a readable summary of what was done, blocked and skipped. It must contain no values, as the existing e2e test already checks.

### Phase 8: Tests

**Unit tests** (`extensions/test/unit/*.test.ts`, plus core vitest with `fake-indexeddb` and jsdom/happy-dom):
- **Tokenizer:** each Layer 1 entity is replaced; the round trip works; `assertClean` throws on a leak in the whole prompt.
- **Router:** small talk never calls the model; the model can't lower risk; an unknown verb is rejected.
- **Page reader** (jsdom, or Playwright in the core's browser tests): each trap type (aria-hidden, inert, overflow-clipped, off-screen, transparent, tiny font, colour equals background, comments/attributes) ends up in `hiddenTexts` and never in `texts`; decoy overlays (both pointer-events kinds) give `reachable=false`.
- **Policy:** property tests where a random, malicious planner proposes out-of-scope, consequential or forbidden actions, and `decide()` never returns `ALLOW` for any of them.
- **Ollama adapter:** request shape, `/api/tags` parsing, CORS 403 mapped to a clear error.
- **Hash chain:** tampering with any line fails verification.

**E2E** (`test/e2e/*.test.ts`, Playwright with the built extension):
- Build a **fixture-site pack** in `test/fixtures/sites/`: a shop, a multi-page booking form, a React SPA, a shadow-DOM form, a page with injection traps, a clickjack overlay, a page that opens a new tab, an SSO redirect, a session that expires on step 3, a payment page with an iframe, and a canvas page. Randomize class names and DOM order on every load so the tests check layout resilience.
- **Model in E2E:** run deterministically against a local OpenAI-compatible mock that answers by reading the redacted prompt, and assert that the mock **never** receives vault values. Add a nightly job against real Ollama (`qwen2.5:7b`) as a smoke test, not as a release gate.
- **Scenarios:**
  - multi-step task completes;
  - injection traps are withheld and never acted on;
  - refusing sends nothing;
  - payment stops at `AT_PAYMENT` with nothing submitted;
  - logout mid-task leads to takeover, then resume, then exactly one submission;
  - a changed layout on the second run still completes;
  - the exported log has no PII and its chain verifies.
- **CI** (`.github/workflows/ci.yml`): add the fixture E2E. Add a check that the store build contains no `127.0.0.1:4173`, `scriptedPlanner` or `demoPortalAdapter`.

### Requirements → mechanism → test

| Requirement | Mechanism | Verified by |
|---|---|---|
| 1. Multi-step tasks on any site | Generic verbs + model planner + learned forms | Fixture booking/shop/SPA E2E |
| 2. Injection and clickjacking | Hardened `hiddenTexts`, scrub, quarantine, multi-point hit-test | Trap and overlay unit + E2E |
| 3. Data stays on device | Tokenizer, whole-prompt `assertClean`, origin-bound release, encrypted vault | Mock model receives no PII |
| 4. Confirmation and payment handoff | `decide()` CONFIRM/HAND_OFF, impact card, `AT_PAYMENT` card | Refuse and payment E2E |
| 5. Honest log | Hash-chained journal with `model_call` and decision events | Chain-tamper unit, export E2E |
| 6. Layout changes and logout | Fuzzy `locate`, `sessionExpired`, SSO resume, journal no-repeat | Randomized-layout and expiry E2E |

**Suggested order:** Phase 0, then 2 and 3 (the security fixes, highest value), then 1, then 4–5, then 6–7, with Phase 8 tests written alongside each phase. If you can't change `b-agent`, Phases 2, 4.1, 5, 6.1, 6.3 and 7.2 can all start in `extensions/` right away.
