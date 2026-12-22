# HBuilderV Custom Endpoint Manager — Design Spec

## Intent and why

Jerome uses custom OpenAI-compatible / endpoint models in VS Code (`chatLanguageModels.json`), and wants to manage them in HBuilderV without manually editing uni-agent's JSON config files. The extension should make custom endpoints first-class: create/edit/delete endpoint groups, import existing VS Code customendpoint groups, and switch the active model used by uni-agent with one click.

## Goals

- HBuilderV VSIX extension named `hbuilderv-custom-endpoint`.
- Sidebar Webview panel for managing custom endpoint groups and models.
- Add/edit/delete endpoint groups and models.
- Secure API-key storage using HBuilderV `SecretStorage`.
- One-click import from VS Code `chatLanguageModels.json` including decryption of `${input:chat.lm.secret.*}` on macOS.
- One-click activation into uni-agent by writing its global config files.
- Status display showing which endpoint/model is currently active for uni-agent.

## Non-goals

- Do not implement HBuilderV native `LanguageModelChatProvider` in this version. HBuilderV has `vscodeAgentFeaturesEnabled=false` and no built-in Copilot chat extension, so native chat is disabled by default. This is an explicit deferred feature.
- Do not modify VS Code configuration; import is read-only.
- Do not support Windows/Linux keychain decryption in the first version; macOS first, with clear error messages elsewhere.

## Constraints

- HBuilderV is based on VS Code 1.129.1; extension host API is standard VS Code extension API.
- Official model behavior is driven by `uni-agent` global files under:
  `~/Library/Application Support/HBuilderV/User/globalStorage/dcloud-ide.uni-agent/` (`api-keys.json`、`settings.json`；`config/config.json` 位于其下 `uni-agent/config/`)
- uni-agent customKey mode requires `api-keys.json` with:
  `UNI_AGENT_BASE_URL`, `UNI_AGENT_API_KEY`, `UNI_AGENT_PROVIDER`, `UNI_AGENT_MODEL`,
  optional `UNI_AGENT_SMALL_FAST_MODEL`, `UNI_AGENT_MODEL_CONTEXT_WINDOW`.
- `settings.json` must contain `"modelSelection": "customKey"` for uni-agent to consume keys.
- `config/config.json` maps `provider.<provider>.models.<model>` for capabilities.
- Provider IDs allowed by uni-agent's custom config file: `openai`, `openai-compatible`, `anthropic`.
- VSCode customendpoint `apiType` values: `chat-completions`, `messages`. Map `messages` to `anthropic`, others to `openai-compatible`.
- Secrets must never be written to `settings.json`, logs, or the webview HTML. The only exception is writing the selected API key to uni-agent's `api-keys.json` as required by uni-agent.

## Approaches considered

1. **uni-agent manager only (selected)**: Use extension SecretStorage + webview; write uni-agent files on activation. Fast, matches actual HBuilderV usage, no dead native chat code.
2. **Native LanguageModelChatProvider**: Register `customendpoint` vendor and implement streaming protocol adapters. Rejected because HBuilderV native chat is disabled, so the feature is mostly unusable and much larger.
3. **Both**: Native provider as experimental. Rejected for first version; can be added later without changing storage or UI.

## User experience

- Activity bar icon "自定义模型" opens a Webview view.
- Panel sections:
  - Header with current uni-agent active model and status.
  - Endpoint group cards with name, API-type badge, base URL, model count, and actions.
  - Buttons: `从 VS Code 导入`, `新增端点`, `刷新`.
- Add/edit dialog: name, API key (password field), API type, base URL, models list (id, display name, URL, max input, max output, vision, tool calling, thinking).
- Per-model action: `设为 uni-agent 模型`.
- Success/error messages shown inline.

## Storage

Extension globalState key `customEndpoints.v1` stores non-secret data:

```json
{
  "groups": [
    {
      "id": "uuid",
      "name": "mimo-tp",
      "apiType": "chat-completions",
      "models": [
        {
          "id": "mimo-v2.6-flash",
          "name": "mimo-v2.6-tp",
          "url": "https://.../v1",
          "maxInputTokens": 1024000,
          "maxOutputTokens": 128000,
          "vision": true,
          "toolCalling": true,
          "thinking": true
        }
      ]
    }
  ],
  "active": {
    "groupId": "uuid",
    "modelId": "mimo-v2.6-flash"
  }
}
```

API key is stored in SecretStorage under key `customEndpoints.apiKey.<groupId>`. A group's non-secret representation exposed to webview omits `apiKey` and includes `hasApiKey`.

## VS Code import

Read `~/Library/Application Support/Code/User/chatLanguageModels.json` (`%APPDATA%/Code/User/chatLanguageModels.json` on Windows). Filter `vendor === "customendpoint"`.

For each group:
- `apiKey` pattern `${input:chat.lm.secret.<hash>}`: decrypt from VS Code `globalStorage/state.vscdb` key `secret://chat.lm.secret.<hash>`.
- On macOS, get generic password `Code Safe Storage` / `Code Key` via `security`, derive 16-byte key with PBKDF2-HMAC-SHA1 (salt `saltysalt`, 1003 iterations), AES-128-CBC with 16 spaces IV, skip 3-byte `v10` prefix, unpad PKCS#7.
- In an Electron extension host, use Node `child_process.execFileSync('security', [...])` and `crypto` module.
- If decryption fails, import group without API key and surface a warning; do not abort all import.

Map models: `maxInputTokens` → `maxInputTokens`, `maxOutputTokens` → `maxOutputTokens`, booleans kept.

Upsert by group name. Active model imported only when it refers to an imported group and model.

## uni-agent activation

`activateModel(groupId, modelId)`:

1. Resolve group + model + key from SecretStorage.
2. Default provider: `apiType === "messages" ? "anthropic" : "openai-compatible"`.
3. Write `api-keys.json` (0600):
   - `UNI_AGENT_BASE_URL` = model.url or group.baseUrl
   - `UNI_AGENT_API_KEY` = key
   - `UNI_AGENT_PROVIDER` = provider
   - `UNI_AGENT_MODEL` = model.id
   - `UNI_AGENT_SMALL_FAST_MODEL` = model.id
   - `UNI_AGENT_MODEL_CONTEXT_WINDOW` = String(maxInputTokens) when > 0
4. Read/merge `settings.json`, set `modelSelection = "customKey"`.
5. Write/merge `config/config.json` with `provider.<provider>.models.<model>`:
   - `name`, `limit.context`, `limit.output`, `attachment`, `reasoning`, `tool_call`,
     `modalities.input` (`text` + `image` when vision), `modalities.output` (`["text"]`).
6. Store active group/model in globalState.
7. Return message telling user to reload HBuilderV window for uni-agent to restart.

Also support `writeManualKeys` only when user explicitly saves; the normal path is activation.

## Error handling

- Missing uni-agent global storage: show a clear error that uni-agent must be opened once.
- Keychain/decryption failure: import rest of groups, report warning.
- Invalid URL: validate starts with `http://` or `https://`.
- Empty API key: activation allowed only after user confirms? No: block activation with message asking to set API key.
- File write failure: show error, keep existing state.

## Security

- Webview uses `enableScripts: true`, nonce CSP, `localResourceRoots` limited to extension media.
- Webview sends only group/model ids; API keys are never posted to the webview except user typing in an edit form (password input).
- Use `postMessage` validation on extension side: whitelist message types and validate shapes.

## Testing plan

- Unit tests with Node built-in test runner (`node --test`):
  - import mapping from VS Code JSON to internal groups
  - decryption vector with test key
  - `apiType` to provider mapping
  - `config.json` merge preserving existing providers/models
  - `api-keys.json` generation and mode 0600
  - webview message validation rejects malformed payloads
- Extension host lane: activation test with mocked `vscode` is not worth heavy harness; validate via `vsce package` and manual smoke in HBuilderV.
- Build: `pnpm run compile` (TypeScript check + esbuild bundle) and `pnpm run package` (VSIX).
- Smoke: install VSIX in HBuilderV, open sidebar, import VS Code config, activate model, verify written files and uni-agent config.

## Resolved builder questions (calls)

- **Active source of truth:** on panel load and `刷新`, re-read uni-agent's `api-keys.json`, `settings.json`, `config.json` and derive active model from them. `globalState.active` is only a cache; the UI shows file-derived state and reconciles if external edits happened.
- **`api-keys.json` write mode:** merge, not replace. Read existing JSON object if present, overwrite the activation keys, preserve unrelated keys. Reject invalid JSON with a clear error rather than deleting the file.
- **Active group/model edited or deleted:** editing does not auto-write uni-agent files; UI marks the active model as "配置已变更，需重新激活". Deleting the active group clears `globalState.active` and warns; uni-agent files are not destructively modified.
- **`writeManualKeys`:** removed. Only `activateModel` writes uni-agent files.
- **VS Code active model:** read `state.vscdb` keys `chat.currentLanguageModel.panel` first, then `chat.currentLanguageModel.editor`; parse `customendpoint/<group>/<model>` and match imported groups/models.
- **uni-agent JSON parsing:** `settings.json` and `config.json` are plain JSON in observed HBuilderV builds. Read with `JSON.parse`; on parse failure, report error and do not overwrite. Preserve unrelated fields by object merge. Write with 2-space JSON and trailing newline.
- **Platform scope:** path resolution supports macOS, Windows, and Linux for both VS Code user data and HBuilderV globalStorage. Secret decryption is implemented for macOS only in v1; other platforms import groups without keys and report a warning.
- **Import key failure/empty key:** upsert non-secret group data, but keep any existing stored key for that group rather than clearing it.
- **Capability mapping:** import `maxInputTokens`, `maxOutputTokens`, `vision`, `toolCalling`, `thinking` directly from VS Code model fields.

## Open questions resolved as calls

- Plugin name `hbuilderv-custom-endpoint`; publisher `local`.
- Project lives outside `jjhrglj` at `/Users/jerome/Developer/AI/hbuilderv-custom-endpoint`.
- Use TypeScript + esbuild; no webview framework dependency (plain HTML/CSS/JS) to keep VSIX small.
- No network calls from the webview.
- Use `@vscode/vsce` as devDependency for packaging.
- Keep this design version at v1; future native provider is explicitly deferred.
