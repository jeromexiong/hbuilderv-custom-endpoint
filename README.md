# HBuilderV 自定义模型

在 HBuilderV 中管理 customendpoint 端点组，从 VS Code 导入模型，并一键把模型配置写入 uni-agent。

## 安装

1. 从 [Releases](https://github.com/jeromexiong/hbuilderv-custom-endpoint/releases/latest) 下载 `hbuilderv-custom-endpoint-<version>.vsix`。
2. 在 HBuilderV 扩展视图点击右上角 `...`，选择「从 VSIX 安装」，选中下载的文件。

## 使用

![自定义模型面板](media/panel-real.png)

1. 点击左侧活动栏「自定义模型」图标，或命令面板执行「自定义模型: 打开自定义模型面板」。
2. 添加端点：
   - 导入：点击「从 VS Code 导入」，读取 VS Code `chatLanguageModels.json` 中 `customendpoint` 端点组。
   - 手动：点击「新增端点」，填写名称、API 类型、Base URL、API Key，点击「添加模型」添加模型后点击「保存」。
3. 点击模型右侧「切换」：
   - 写入 uni-agent 配置后**自动刷新**（重启扩展宿主并自动重开面板），无需手动重载窗口。
   - uni-agent 底部模型选择器显示**「分组名/模型名」**（如 `mimo-tp/mimo-v2.6-tp`），不再是 `provider/modelId`。

## 显示名与真实模型 ID

uni-agent 自定义 Key 模式的显示名固定为 `UNI_AGENT_MODEL`，且默认直接用作请求模型 ID。本插件把 `UNI_AGENT_MODEL` 写成「分组名/模型名」，并安装一个轻量 uni-agent 插件（`uni-agent/config/plugin/custom-endpoint-alias.js`）把该显示键映射回真实 API 模型 ID——**显示名与请求模型解耦**，界面显示分组名-模型名，实际请求仍用端点要求的真实模型 ID。

## 注意

- 仅 macOS 支持导入时自动解密 VS Code 的 API Key，其他平台需手动填写。
- API 类型 `messages` 映射为 uni-agent 的 `anthropic`，其他类型映射为 `openai-compatible`。
- API Key 保存在 HBuilderV 的 SecretStorage 中；写入 uni-agent 时仅落盘到 `api-keys.json`（0600）。
- 激活时写入路径（uni-agent 实际读取位置）：
  - macOS: `~/Library/Application Support/HBuilderV/User/globalStorage/dcloud-ide.uni-agent/`
  - `api-keys.json`、`settings.json` 在根目录；`config/config.json`、`custom-endpoint-alias.json`、`plugin/custom-endpoint-alias.js` 在 `uni-agent/config/` 下
- 自动刷新内部使用「重启扩展宿主」（Developer: Restart Extension Host）；若被拦截会提示手动重载窗口。

## 发布

```bash
pnpm version patch   # 或 minor / major
git push --follow-tags
```

推送 `v*.*.*` 标签后，GitHub Actions 会校验标签与 `package.json` 版本一致，构建 `hbuilderv-custom-endpoint-<version>.vsix` 并发布到 Release。
