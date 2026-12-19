"""End-to-end regression for the public scripted exercise."""

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from tools.offline_case import exercise


@pytest.mark.parametrize("rounds", [0, 2])
async def test_scripted_migration(rounds: int) -> None:
    result = await exercise(rounds)
    assert result["calls"] == 10 + rounds * 4
    phases = result["by_phase"]
    assert phases.get("P4", 0) == rounds * 4
    assert phases["P6"] == 1
    trace = result["trace"]
    verdicts = [e["reply"]["status"] for e in trace if e["key"].startswith("P5:")]
    assert verdicts == ["NEED_REVISION", "PASS"]
    assert "180 秒" in result["minutes"]
    fixture = Path(__file__).resolve().parents[1] / "docs" / "assets" / "trace.json"
    published = json.loads(fixture.read_text(encoding="utf-8"))
    assert result == next(row for row in published if row["debate_rounds"] == rounds)
