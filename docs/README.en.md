# AI Council

[中文](../README.md) · [Quick start](#quick-start) · [Connect models](#connect-models) · [Session commands](#session-commands)

**Ask several models for independent proposals, then have them review one draft together.** Follow the discussion in a browser or terminal and export a plan with steps, assumptions, risks and open questions.

> **Example question**
>
> Our three-person team has two weeks to migrate a database. We can afford five minutes of downtime. What should we test, and when should we roll back?

## Quick start

**Windows** users can download `ai-council.exe` or extract `ai-council-win64.zip` from [GitHub Releases](https://github.com/xmwy0712/ai-council/releases). Choose the installer for a Start menu shortcut.

**Python 3.11+** users can download the [v1.3.1 wheel](https://github.com/xmwy0712/ai-council/releases/download/v1.3.1/ai_council-1.3.1-py3-none-any.whl). Activate a virtual environment and run these commands from the download directory. The package with the same name on PyPI belongs to a different project.

```bash
python -m pip install ./ai_council-1.3.1-py3-none-any.whl
council run "How can we test a five-minute rollback?"
```

With no configuration file, the built-in `fake` adapter uses scripted replies in Chinese. This demo needs no API key. Look for the configuration source and session ID in the terminal.

For the browser interface, run `council serve` and open the [local dashboard](http://127.0.0.1:8765). You can pause a session, answer questions from the judge and download the minutes.

## Connect models

1. Add the required keys in **Settings** or run `council key set OPENAI_API_KEY` and enter the value at the prompt. The app saves keys in the operating system's keyring.
2. Start a session and select a model for each participant. Assign a separate node to the judge if enabled. Saving a key alone leaves the demo models in place.
3. Check the lineup and attachments. Remote services receive the question and relevant attachment content. Each round can incur multiple billable calls.

For local inference, see the [Ollama and vLLM notes](PROVIDERS.md). For terminal use, copy the [example configuration](../config.example.toml) to `config.toml`, replace the demo nodes and prepare a file called `plan.md`. The default attachment types are `.txt`, `.md`, `.json` and `.csv`.

```bash
council config-check --config ./config.toml
council run --config ./config.toml "Review the plan" -f plan.md
```

## How a proposal evolves

1. **Propose.** Participants write one proposal each without seeing the other drafts. The judge or the user picks a draft.
2. **Review.** Other participants flag issues and debate unresolved points. For example, does the five-minute window include data validation?
3. **Decide.** The independent judge can accept the plan, request a revision or ask for your input. The author submits a full revision for the next review.

A session can also end at the round limit. Check the verdict and remaining disagreements before acting on the plan.

## Session commands

| Task | Command |
| --- | --- |
| Find a session ID | `council sessions` |
| Resume | `council resume ID` |
| Export minutes | `council export ID notes.md` |

Replace `ID` with your session ID. Resume with the original configuration and data directory to reuse completed calls. Choose an unused filename for export.

**Local data.** The app stores sessions and configuration in its data directory (`%LOCALAPPDATA%\ai-council` on Windows, `$XDG_DATA_HOME/ai-council` elsewhere with a fallback to `~/.local/share/ai-council`) and writes exports to the path you choose. A command-line model adapter launches the corresponding external tool.

**Model discovery.** Online updates are off by default. When enabled, discovery queries provider endpoints and may consult a public catalog (OpenRouter by default). Discovered models fill gaps in the registry.

[Architecture](ARCHITECTURE.md) · [Providers](PROVIDERS.md) · [Changelog](../CHANGELOG.md) · [CI](https://github.com/xmwy0712/ai-council/actions/workflows/ci.yml) · [MIT license](../LICENSE)
