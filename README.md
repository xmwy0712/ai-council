# ![](council/web/static/favicon.svg) AI Council

[English](docs/README.en.md) · [快速开始](#快速开始) · [接入真实模型](#接入真实模型) · [离线案例](docs/DEMO.md) · [参与开发](CONTRIBUTING.md)

**让多个模型独立提案，再围绕一份主案交叉评审。** 你可以在浏览器或终端跟进讨论，导出一份包含执行步骤、前提假设、风险和待确认问题的会议纪要。

> **停写最多五分钟，什么时候必须回滚？** 在这场离线演练里，评审追问了一个初稿漏掉的问题——如果校验用完五分钟，谁来给回切留时间？

[![离线演练的终稿和事件时间线，点击查看演练过程](docs/assets/session.png)](docs/DEMO.md)

[看演示动图](docs/assets/session.gif) · [读会谈纪要](docs/assets/minutes.md) · [比较调用次数](docs/DEMO.md#辩论增加多少次调用)

截图来自当前源码，使用预设回答。下方的已发布版本提供通用演示。

## 快速开始

**Windows** 用户可在 [GitHub Releases](https://github.com/xmwy0712/ai-council/releases) 下载单文件 `ai-council.exe`，或解压 `ai-council-win64.zip`。在程序所在目录用 PowerShell 运行 `.\ai-council.exe serve`，再打开[本地界面](http://127.0.0.1:8765)。

**Python 3.11+** 用户可下载 [v1.3.1 的 wheel 安装包](https://github.com/xmwy0712/ai-council/releases/download/v1.3.1/ai_council-1.3.1-py3-none-any.whl)，在虚拟环境中进入下载目录，运行以下命令。PyPI 上的同名包属于另一个项目。

```bash
python -m pip install ./ai_council-1.3.1-py3-none-any.whl
council run "数据库迁移前，怎样验证五分钟内能回滚？"
```

没有配置文件时，内置的 `fake` 模型使用预设回答，无需密钥。终端如提示选择主案，可输入 `n1`。记下会话 ID，稍后可[续跑或导出](#使用指南)。

从源码安装时，在仓库根目录的独立虚拟环境里运行 `python -m pip install .`。当前源码的发行名为 `ai-council-engine`，导入名和命令仍是 `council`。

想在浏览器里操作，运行 `council serve`，再打开 [本地界面](http://127.0.0.1:8765)。你可以暂停会谈、回应裁定者的问题或下载纪要。

## 接入真实模型

1. 在网页的**设置 → 密钥**中添加所需密钥。也可以在终端运行 `council key set OPENAI_API_KEY`，按提示输入。应用通过系统钥匙串保存密钥。
2. 新建会谈，在阵容中为参与者选择模型。如果启用裁定者（Judge），为它指定独立节点。只保存密钥不会替换演示模型。
3. 提交前核对阵容和附件。使用远程模型会将问题和相关附件内容发送给所选服务，多轮讨论可能产生多次计费。

使用本地模型可查看 [Ollama 和 vLLM 的接入说明](docs/PROVIDERS.md)。命令行用户可复制 [配置示例](config.example.toml) 为 `config.toml`，按注释替换演示节点，准备好 `plan.md` 后运行以下命令。

```bash
council config-check --config ./config.toml
council run --config ./config.toml "请审查迁移计划" -f plan.md
```

默认支持 `.txt`、`.md`、`.json` 和 `.csv` 附件。

## 如何形成主案

1. **独立提案**。参与者看不到彼此的初稿，每人提交一份方案。裁定者或用户选出主案。
2. **交叉评审**。其他参与者指出问题，再围绕尚未解决的分歧辩论。以迁移为例，评审可以追问「五分钟是否包括数据校验？」。
3. **裁定与修订**。独立裁定者可通过主案、要求作者修订，或请你决定关键取舍。作者提交完整新版后，流程可再次进入评审。

达到轮次上限也会结束会谈。**导出前请核对裁定结果和未解决的分歧**，尤其是需要实测的指标。

## 使用指南

| 任务 | 终端命令 |
| --- | --- |
| 查看会话 ID | `council sessions` |
| 从断点继续 | `council resume ID` |
| 导出纪要 | `council export ID notes.md` |

将 `ID` 替换为实际会话 ID。续跑时沿用原配置和数据目录，已完成的调用会复用。导出时请选择未占用的文件名。

**数据存在哪里？** 默认数据目录为 Windows 的 `%LOCALAPPDATA%\ai-council` 或其他平台的 `$XDG_DATA_HOME/ai-council`（未设置时为 `~/.local/share/ai-council`）。应用在此保存会话并查找 `config.toml`，导出时写入指定路径。使用本地命令行工具作为模型时，应用会启动相应的外部程序。

**模型清单如何更新？** 默认关闭在线更新。启用后会查询厂商接口，也可能访问公共目录（默认使用 OpenRouter）来补全模型信息。自动发现只补充缺失的模型。

[反馈问题](https://github.com/xmwy0712/ai-council/issues/new/choose) · [会谈架构](docs/ARCHITECTURE.md) · [厂商参数](docs/PROVIDERS.md) · [更新日志](CHANGELOG.md) · [持续集成](https://github.com/xmwy0712/ai-council/actions/workflows/ci.yml) · [MIT 许可](LICENSE)
