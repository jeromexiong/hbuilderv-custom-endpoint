# HBuilderV Custom Endpoint Manager Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a HBuilderV VSIX extension to manage custom endpoint groups, import VS Code `chatLanguageModels.json`, and activate a selected model into uni-agent.

**Architecture:** A TypeScript VS Code extension with a sidebar Webview panel. Pure Node modules handle VS Code import and uni-agent file writing; thin VS Code glue handles SecretStorage, Webview, and commands. Tests use Node's built-in test runner on the pure modules.

**Tech Stack:** TypeScript, esbuild, VS Code Extension API, Node.js built-ins (`fs`, `path`, `os`, `crypto`, `child_process`), `@vscode/vsce`.

**Spec:** `docs/superpowers/specs/2026-12-22-hbuilderv-custom-endpoint-design.md`

## Global Constraints

- Extension name: `hbuilderv-custom-endpoint`; publisher: `local`.
- HBuilderV extension host is VS Code 1.129.1 compatible.
- API keys live in `SecretStorage`; never in `settings.json`, logs, or webview HTML. Only `activateModel` writes the selected key to uni-agent `api-keys.json`.
- macOS secret decryption only in v1; other platforms import groups without keys and warn.
- uni-agent config paths: `HBuilderV/User/globalStorage/dcloud-ide.uni-agent/` (`api-keys.json`、`settings.json`；`config/config.json` 位于 `uni-agent/config/`).
- `api-keys.json` writes are merges, mode `0600`, and preserve unrelated keys.
- `settings.json` and `config.json` are plain JSON object merges; on parse failure report error and do not overwrite.
- `chatLanguageModels.json` import filters `vendor === "customendpoint"`, upserts by group name, and keeps existing keys when decryption/import key is missing.
- Active uni-agent state is derived by reading uni-agent files; `globalState.active` is cache only.
- Valid provider mapping: `apiType === "messages"` → `anthropic`; otherwise `openai-compatible`.
- URL validation: must start with `http://` or `https://`.

## Review Focus

- Editing a group while it is active should mark stale without silently rewriting uni-agent files.
- Deleting the active group should clear cached active state and warn, not corrupt uni-agent files.
- Import with a malformed/undecryptable key must keep the previously stored key and still import model metadata.
- Writing `api-keys.json` when existing JSON is invalid must fail safely without clobbering the file.
- Webview messages with unknown types or malformed shapes must be rejected safely.

---

### Task 1: Project scaffold and build pipeline

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `src/extension.ts`
- Create: `.gitignore`
- Test: `test/scaffold.test.mjs`

**Interfaces:**
- Produces: `pnpm run compile` builds `dist/extension.js`; `pnpm run test` runs `node --test`.

- [ ] **Step 1: Create project manifests and minimal entry**

`package.json` must declare publisher `local`, name `hbuilderv-custom-endpoint`, `main: "./dist/extension.js"`, contributes activity bar container + webview view (`customEndpoints.view`), commands `customEndpoints.refresh`, `customEndpoints.importVSCode`, `customEndpoints.addGroup`, scripts `compile`, `test`, `package`. Dependencies: none runtime; devDependencies: `typescript`, `esbuild`, `@types/vscode`, `@types/node`.

`tsconfig.json`: strict, CommonJS, outDir unused (esbuild bundles), target ES2022.

`src/extension.ts`: minimal `activate()` that registers a webview view provider stub and logs activation; `deactivate()` no-op.

`.gitignore`: `node_modules/`, `dist/`, `*.vsix`.

- [ ] **Step 2: Write scaffold test**

Test asserts `package.json` contributes `customEndpoints.view`, extension name, and activation; asserts `dist/extension.js` exists after compile (test is run after compile in task 2; for now test can assert manifest fields only and be expanded later).

- [ ] **Step 3: Install dependencies and run compile/test**

Run: `pnpm install --lockfile-only false` (or `pnpm install`), then `pnpm run compile` and `pnpm run test`.
Expected: compile emits `dist/extension.js`; test passes.

- [ ] **Step 4: Commit**

```bash
git add package.json pnpm-lock.yaml tsconfig.json src/extension.ts .gitignore test/scaffold.test.mjs
git commit -m "chore: scaffold HBuilderV custom endpoint extension"
```

### Task 2: Data model and validation

**Files:**
- Create: `src/types.ts`
- Create: `src/validation.ts`
- Test: `test/validation.test.mjs`

**Interfaces:**
- Produces: `EndpointGroup` (id, name, apiType, models, baseUrl?), `EndpointModel` (id, name, url, maxInputTokens, maxOutputTokens, vision, toolCalling, thinking), `GroupView` (omits asset key; includes `hasApiKey`), `validateGroupInput(input): {ok:true, value: EndpointGroup} | {ok:false, error:string}`.

- [ ] **Step 1: Write failing tests**

Tests:
- valid group passes and trims name/model ids
- invalid URL rejected ({ok:false})
- empty name/group with zero models rejected
- apiType other than `chat-completions|messages` rejected
- boolean fields coerced/validated

- [ ] **Step 2: Run `pnpm run test`; verify fail**

- [ ] **Step 3: Implement types and validator**

`src/types.ts` exports interfaces. `src/validation.ts` implements `validateGroupInput`, URL check, model array validation, default `baseUrl` optional, numeric fields non-negative integers.

- [ ] **Step 4: Run `pnpm run test`; verify pass**

- [ ] **Step 5: Commit**

### Task 3: VS Code import module

**Files:**
- Create: `src/vscodeImport.ts`
- Test: `test/vscodeImport.test.mjs`

**Interfaces:**
- Produces: `parseVSCodeProviders(rawJson: unknown): ImportedGroup[]`; `importVSCodeGroups(deps): ImportResult` where deps include `vscodeUserDir`, `readSecret(key): Promise<string|undefined>`, `platform`.

- [ ] **Step 1: Write failing tests**

Tests:
- filters only `vendor === "customendpoint"`
- maps `apiType`, model fields, and keeps capabilities
- extracts secret ref hash from `${input:chat.lm.secret.abc}`
- upserts by group name and keeps existing stored key when import key fails
- reads active model from supplied active ids `customendpoint/<group>/<model>`

- [ ] **Step 2: Run tests; verify fail**

- [ ] **Step 3: Implement `parseVSCodeProviders` and `importVSCodeGroups`**

Pure mapping first; file reading can be in separate helper `readChatLanguageModels(userDir)` and `readSelectedModelIds(stateVscdbPath)` so tests can inject fixtures. Secret ref regex `^\$\{input:chat\.lm\.secret\.(.+)\}$`. Model capability mapping keys: `maxInputTokens`, `maxOutputTokens`, `vision`, `toolCalling`, `thinking`.

- [ ] **Step 4: Run tests; verify pass**

- [ ] **Step 5: Commit**

### Task 4: Secret storage abstraction and macOS decryption

**Files:**
- Create: `src/secrets.ts`
- Test: `test/secrets.test.mjs`

**Interfaces:**
- Produces: `decryptMacVSCodeSecret(secretDbPath, secretKey, options?): string | undefined`; `parseVSCodeSecretRow(raw: string): Buffer | undefined`; `deriveMacKey(masterKey: string): Buffer`.

- [ ] **Step 1: Write failing tests**

Tests use a known vector: masterKey `"test-master"`, plaintext `"sk-test"`, build `v10` AES-CBC ciphertext and assert decrypt matches; malformed base64 returns undefined; wrong key throws or returns undefined.

- [ ] **Step 2: Run tests; verify fail**

- [ ] **Step 3: Implement secrets module**

Use `crypto.pbkdf2Sync(masterKey, "saltysalt", 1003, 16, "sha1")`, `aes-128-cbc`, IV 16 spaces, skip 3-byte `v10` prefix, PKCS#7 unpad. `decryptMacVSCodeSecret` reads `state.vscdb` via `sqlite3` `execFileSync` with `SELECT value FROM ItemTable WHERE key = ?` (use parameter-safe arg handling: sqlite3 CLI doesn't bind params, so escape single quotes by doubling and validate key against `/^[A-Za-z0-9._-]+$/`). Reads master key via `security find-generic-password -w -s "Code Safe Storage" -a "Code Key"`.

- [ ] **Step 4: Run tests; verify pass**

- [ ] **Step 5: Commit**

### Task 5: uni-agent config writer and reader

**Files:**
- Create: `src/uniAgent.ts`
- Test: `test/uniAgent.test.mjs`

**Interfaces:**
- Produces: `getUniAgentDir(platform, env): string`; `readUniAgentState(dir): UniAgentState`; `activateModel(dir, group, model, apiKey): ActivationResult`; `mergeConfigJson(existing, provider, model): object`; `mergeApiKeys(existing, values): object`.

- [ ] **Step 1: Write failing tests**

Tests:
- `getUniAgentDir` returns macOS Library path, Windows `%APPDATA%/HBuilderV/User/globalStorage/...`, Linux config path
- `mergeConfigJson` preserves other providers/models and updates target model
- `mergeApiKeys` preserves unknown keys, overwrites activation keys
- `activateModel` rejects invalid existing JSON and does not overwrite
- `activateModel` writes `api-keys.json` with mode 0600 and sets `settings.json.modelSelection = "customKey"`
- `readUniAgentState` derives active group provider/model from files

- [ ] **Step 2: Run tests; verify fail**

- [ ] **Step 3: Implement file IO with dependency-injected `fs` for temp-dir tests**

Use temp dirs in tests, real functions in extension. Merge JSON objects shallowly but preserve nested provider records via deep merge helper. `readUniAgentState` returns `{ activeModel?: {provider, modelId}, modelSelection?: string, hasApiKeys: boolean }`.

- [ ] **Step 4: Run tests; verify pass**

- [ ] **Step 5: Commit**

### Task 6: Storage service (globalState + SecretStorage adapters)

**Files:**
- Create: `src/store.ts`
- Test: `test/store.test.mjs`

**Interfaces:**
- Produces: `Store` class with `listGroups()`, `getGroup(id)`, `saveGroup(group, apiKey?)`, `deleteGroup(id)`, `getApiKey(groupId)`, `setApiKey(groupId, key)`, `getActive()`, `setActive(active)`, `clearActive()`, `toView()`.

- [ ] **Step 1: Write failing tests**

Tests with fake globalState Map and fake SecretStorage Map:
- saving/listing/roundtrip group omits key from view
- hasApiKey flag reflects secret presence
- delete clears secret and clears active if matching
- malformed stored data is recovered to empty state

- [ ] **Step 2: Run tests; verify fail**

- [ ] **Step 3: Implement store with adapters**

Define minimal interfaces `MementoLike`, `SecretStorageLike` so tests avoid `vscode` module. Extension constructs adapters from `context.globalState` and `context.secrets`.

- [ ] **Step 4: Run tests; verify pass**

- [ ] **Step 5: Commit**

### Task 7: Webview HTML and message protocol

**Files:**
- Create: `src/webviewMessage.ts`
- Create: `media/main.js`
- Create: `media/style.css`
- Create: `src/webviewHtml.ts`
- Test: `test/webviewMessage.test.mjs`

**Interfaces:**
- Produces: `parseWebviewMessage(raw: unknown): WebviewMessage | {type:"invalid"; error:string}`; `renderHtml(nonce, cspSource, scriptUri, styleUri): string`.

- [ ] **Step 1: Write failing tests**

Tests:
- valid messages: `ready`, `refresh`, `importVSCode`, `saveGroup`, `deleteGroup`, `activateModel`, `openEdit`
- rejects unknown type, non-object, missing required ids, oversized/extra fields not breaking parse, invalid IDs
- HTML includes CSP nonce, script/style tags, and no inline API key placeholder

- [ ] **Step 2: Run tests; verify fail**

- [ ] **Step 3: Implement parser and HTML renderer**

Message shapes:
`{type:"ready"}`, `{type:"refresh"}`, `{type:"importVSCode"}`, `{type:"saveGroup", group: ... , apiKey?: string}`, `{type:"deleteGroup", groupId}`, `{type:"activateModel", groupId, modelId}`, `{type:"openEdit", groupId}`.

`media/main.js` renders groups as cards with buttons and an edit form modal; communicates via `acquireVsCodeApi`. Keep no framework. `media/style.css` uses VS Code CSS variables.

- [ ] **Step 4: Run tests; verify pass**

- [ ] **Step 5: Commit**

### Task 8: Webview view provider and extension wiring

**Files:**
- Create: `src/panel.ts`
- Modify: `src/extension.ts`
- Test: `test/panel.test.mjs`

**Interfaces:**
- Produces: `createPanelController(deps).handleMessage(message): Promise<void>` where deps are store, vscodeImport, uniAgent, postMessage, webviewUri helpers.

- [ ] **Step 1: Write failing tests**

Tests for controller:
- `refresh` posts view + uni-agent derived state
- `saveGroup` stores group, updates key, posts refreshed state
- `importVSCode` calls import adapter, stores results, posts warning
- `activateModel` resolves group/model/key, calls activation, posts success/error
- delete active group clears active and warns

- [ ] **Step 2: Run tests; verify fail**

- [ ] **Step 3: Implement panel controller and provider**

Extension `activate()` registers WebviewViewProvider for `customEndpoints.view`, registers commands `customEndpoints.refresh`, `customEndpoints.importVSCode`, `customEndpoints.addGroup` that focus the view and post commands. Commands in `package.json` contributed in command palette and view title.

- [ ] **Step 4: Run tests; verify pass**

- [ ] **Step 5: Commit**

### Task 9: Extension package metadata, command palette, icon, README

**Files:**
- Modify: `package.json`
- Create: `media/icon.svg`
- Create: `README.md`
- Test: `test/package.test.mjs`

**Interfaces:**
- Produces valid VSIX contribution points; package test asserts required fields.

- [ ] **Step 1: Write failing tests**

Assert package.json has:
- `publisher: local`, `name`, `displayName` Chinese/English, `activationEvents`, `main`
- `contributes.viewsContainers.activitybar` id `customEndpoints`, icon path exists
- `contributes.views.customEndpoints` id `customEndpoints.view`
- commands listed
- `engines.vscode` `^1.90.0` or compatible floor
- `media/icon.svg` exists and README exists

- [ ] **Step 2: Run tests; verify fail**

- [ ] **Step 3: Complete metadata, icon, README**

README covers install, import, activation, security notes, limitations (macOS keychain only).

- [ ] **Step 4: Run `pnpm run test`; verify pass**

- [ ] **Step 5: Commit**

### Task 10: Build VSIX and smoke test preparation

**Files:**
- Modify: `package.json` (package script)
- Create: `test/build.test.mjs`

**Interfaces:**
- Produces: `pnpm run compile` and `pnpm run package` produce a `.vsix` in project root.

- [ ] **Step 1: Write failing test**

After `pnpm run compile`, test asserts `dist/extension.js` exists and `package.json` has no `dependencies` runtime packages (or only allowed).

- [ ] **Step 2: Run compile and test; verify pass**

- [ ] **Step 3: Run `pnpm run package`**

Run: `pnpm run package` (`vsce package --no-dependencies -o hbuilderv-custom-endpoint.vsix`).
Expected: VSIX produced, no warnings that block installation.

- [ ] **Step 4: Smoke instructions**

Add manual smoke steps to README: install VSIX, open sidebar, import VS Code, activate `mimo-tp/mimo-v2.6-flash`, verify files. Actual GUI install is manual by user.

- [ ] **Step 5: Commit**

### Task 11: Final verification and cleanup

**Files:**
- Modify as needed based on test results.

- [ ] **Step 1: Run full test suite**

Run: `pnpm run compile && pnpm run test`.
Expected: all tests pass.

- [ ] **Step 2: Run package**

Run: `pnpm run package`.
Expected: VSIX exists.

- [ ] **Step 3: Clean temporary files**

Remove any files under `docs/99_临时` or test temp dirs that remain in repo. Do not remove `node_modules` (needed locally) unless project rules ask.

- [ ] **Step 4: Final commit**

Commit any fixes.
