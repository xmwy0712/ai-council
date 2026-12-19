# 参与 AI Council 开发

[中文首页](README.md) · [English overview](docs/README.en.md) · [会谈架构](docs/ARCHITECTURE.md) · [离线演练](docs/DEMO.md)

## 先复现，再改动

遇到问题时，先搜索[已有议题](https://github.com/xmwy0712/ai-council/issues)。如果问题只在特定服务上出现，注明适配器、模型 ID 和错误类别即可。请用虚构问题和最小输入复现，公开内容里不要附密钥、个人路径、会话数据库或完整配置。

仓库要求 Python 3.11 及以上版本。以下命令在仓库根目录运行，使用 [uv](https://docs.astral.sh/uv/) 建立隔离环境。第一次同步会下载依赖，完成后可离线运行演练和测试。

```bash
uv sync --locked --extra dev
uv run --offline python -m tools.offline_case
uv run --offline pytest tests/test_offline_case.py -q
```

`ai-council-engine` 是当前源码的 Python 发行名。导入名和终端命令都是 `council`。如果电脑上已安装旧版本，请使用独立虚拟环境，避免两个发行包同时提供同一个命令。旧版安装包仍在 [Releases](https://github.com/xmwy0712/ai-council/releases) 中。

## 按改动选择检查

| 改动 | 建议检查 |
| --- | --- |
| 文档或图片 | 运行 `uv run --offline pytest tests/test_doc_links.py`，查看中英文首页和窄屏排版。 |
| 会谈阶段或持久化 | 在 `tests/` 补入最小回归用例，检查中断与恢复。 |
| 模型或厂商参数 | 同步 [参数表](docs/PROVIDERS.md)，标明来源、日期和未验证项。用模拟响应覆盖错误分支。 |
| Web 界面 | 记录浏览器、窗口宽度、语言和主题。截图只使用离线样例。 |
| 安装与发布 | 检查 `tests/test_packaging.py`、`tests/test_release_notes.py` 和新环境安装结果。 |

完整检查与 GitHub Actions 使用相同的代码质量工具。文档测试会检查根目录和 `docs/` 下的 Markdown 相对路径、图片和标题锚点。外部网址需单独核实。

```bash
uv run --offline ruff format --check .
uv run --offline ruff check .
uv run --offline mypy --no-incremental
uv run --offline pytest tests -q
```

## 提交说明

每次提交尽量围绕一个问题。说明复现步骤、原有行为、修改后的行为，以及已执行和未执行的检查。涉及界面时附上脱敏截图，涉及性能时给出输入、环境和对照条件。测试使用模拟适配器，避免真实服务费用和私人数据外发。

维护者可在 GitHub Actions 中手动运行 **Offline demo**。该工作流在临时环境中安装录制依赖，生成离线会谈记录、浏览器截图、GIF 和分享图，保留 7 天。更新首页前请核对录制内容，再把需要长期保存的文件放入 `docs/assets/`。
