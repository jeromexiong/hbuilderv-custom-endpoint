# HBuilderV 自定义模型

在 HBuilderV 中管理 customendpoint 端点组，从 VS Code 导入模型，并一键把模型配置写入 uni-agent。

![自定义模型面板](design-demos/shots/panel-real.png)

## 功能

- 模态 Webview 弹框：Hero 当前模型读数 + Bento 统计 + 两列通道卡片
- 点击左侧活动栏「自定义模型」图标直接弹出弹框并自动收起侧栏
- 新增 / 编辑 / 删除端点组和模型
- 从当前 VS Code 的 `chatLanguageModels.json` 导入 `vendor: customendpoint` 端点组
- 激活模型时写入 uni-agent 的 `api-keys.json`、`settings.json`、`config/config.json`
- API Key 保存在 HBuilderV `SecretStorage`，不会写进面板或日志

## 界面预览

### 方向二 · 控制台（最终实现）

![控制台方向](design-demos/shots/dir-2-wide.png)

### 备选方向

| 方向一 · 索引台 | 方向三 · 功能清单 |
| --- | --- |
| ![](design-demos/shots/dir-1-wide.png) | ![](design-demos/shots/dir-3-wide.png) |

## 安装

构建 VSIX：

```bash
pnpm install
pnpm run compile
pnpm run package
```

在 HBuilderV 扩展视图选择「从 VSIX 安装」，选择生成的 `hbuilderv-custom-endpoint.vsix`。

## 使用

1. 点击左侧活动栏「自定义模型」图标，会直接弹出模态 Webview 弹框；或使用命令面板「自定义模型: 打开自定义模型面板」。
2. 点击「从 VS Code 导入」，会读取 VS Code 的 `chatLanguageModels.json` 并尝试解密 API Key（macOS）。
3. 在某个模型上点击「设为 uni-agent 模型」。
4. 按提示重载 HBuilderV 窗口，让 uni-agent 重新加载配置。

也可以点击「新增端点」，手动填写端点组、Base URL、API Key 和模型列表。

## 说明

- 激活时写入路径（uni-agent 实际读取位置）：
  - macOS: `~/Library/Application Support/HBuilderV/User/globalStorage/dcloud-ide.uni-agent/`
  - Windows: `%APPDATA%/HBuilderV/User/globalStorage/dcloud-ide.uni-agent/`
  - Linux: `~/.config/HBuilderV/User/globalStorage/dcloud-ide.uni-agent/`
  - `api-keys.json`、`settings.json` 在 `dcloud-ide.uni-agent/` 根下；`config/config.json` 在 `dcloud-ide.uni-agent/uni-agent/config/` 下
- VS Code API Key 自动解密仅支持 macOS（使用 Keychain 中 `Code Safe Storage` 密钥）。其他平台会导入端点组和模型，但需要手动填写 API Key。
- API 类型 `messages` 会映射为 uni-agent 供应商 `anthropic`，其他映射为 `openai-compatible`。
- 本版本不实现 HBuilderV 原生 `LanguageModelChatProvider`。

## 开发

```bash
pnpm run compile
pnpm run test
pnpm run package
```
