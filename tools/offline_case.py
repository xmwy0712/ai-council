"""Reproducible migration exercise. All responses are fixtures, never model calls."""

from __future__ import annotations

import argparse
import asyncio
import json
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory

from council.adapters.fake import FakeAdapter
from council.core.config import Config, default_config
from council.core.contracts import Adapter, ChatRequest
from council.core.events import CallCompleted, CallIssued
from council.core.orchestrator import CouncilEngine
from council.core.store import EventStore
from council.export import render_markdown

QUESTION = "【离线演示】三人团队迁移数据库，停写最多五分钟。何时必须回滚？"
PROPOSALS = {
    "n1": "提前同步数据。停写后追平增量并校验，再切换到新库。",
    "n2": "在维护窗口内导出全量快照，恢复到新库后对账再开放写入。",
    "n3": "按租户分批迁移。每批停写、核对余额，再切换该批流量。",
}
ISSUES = {
    "n2": {"id": "clock", "severity": "must", "text": "五分钟从何时起算？"},
    "n3": {"id": "rollback", "severity": "must", "text": "校验超时后还能留多久回切？"},
}
REVISION = {
    "proposal": "从停止接收写入开始计时。第 180 秒仍未通过校验就回切，留出 120 秒恢复。",
    "assumptions": ["演练已证明回切或放行新库可在 120 秒内完成，决策前新库不接收写入。"],
    "steps": [
        "甲冻结写入并开始计时，乙核对增量位点，丙核对余额和记录数。",
        "180 秒内位点追平且两项核对一致才放行新库，否则恢复旧库写入。",
        "记录首笔成功写入时间，超过 300 秒即记为演练失败。",
    ],
    "risks": ["120 秒为本例设定，实际演练不满足时须重新分配窗口。"],
    "change_summary": "明确起点、验收指标和回切截止时间。",
}


def reply(req: ChatRequest) -> str:
    phase = req.metadata["phase"]
    node = req.metadata["node_id"]
    first = req.metadata["round"] == "1"
    # In the browser users can also select n2 or n3. In that case n1 reviews both risks.
    issues = [ISSUES[node]] if node in ISSUES else list(ISSUES.values())
    body: dict[str, object]
    if phase == "P1":
        body = {"proposal": PROPOSALS[node]}
    elif phase == "P3":
        body = {"issues": issues if first else []}
    elif phase == "P4":
        if not first:
            body = {"conceded": ["新版明确了时限和回切条件。"]}
        elif req.metadata["idempotency_key"].endswith("#d1"):
            body = {"still_disputed": issues}
        else:
            body = {"rebuttals": ["计时须含回切，不能把全部 300 秒留给校验。"]}
    elif phase == "P5" and first:
        body = {
            "status": "NEED_REVISION",
            "must_fix": list(ISSUES.values()),
            "rationale": "缺少计时起点与回切预算。",
        }
    elif phase == "P5":
        body = {"status": "PASS", "rationale": "计时起点和回切预算均已写明。"}
    elif phase == "P6":
        body = dict(REVISION)
    else:
        raise ValueError(f"Unexpected phase {phase}")
    return json.dumps(body, ensure_ascii=False)


def adapters(config: Config, delay: float = 0.0) -> dict[str, Adapter]:
    if any(n.adapter != "fake" for n in config.nodes):
        raise ValueError("This exercise accepts fake nodes only")
    return {
        n.id: FakeAdapter(n.id, model=n.model, responder=reply, delay_s=delay) for n in config.nodes
    }


async def exercise(debate_rounds: int) -> dict[str, object]:
    config = default_config()
    config.council.debate_rounds = debate_rounds
    nodes = adapters(config)
    async with EventStore(":memory:") as store:
        engine = CouncilEngine(store=store, config=config, adapters=nodes)
        try:
            state = await engine.run("migration", QUESTION)
            events = await store.events("migration")
        finally:
            for node in nodes.values():
                await node.close()
    issued = [e.payload for e in events if isinstance(e.payload, CallIssued)]
    done = [e.payload for e in events if isinstance(e.payload, CallCompleted)]
    if state.selected != "n1" or state.status.value != "completed":
        raise RuntimeError("Expected a completed exercise with the first proposal")
    if len(issued) != len(done) or any(c.repaired for c in done):
        raise RuntimeError("Unexpected failure or repair")
    return {
        "debate_rounds": debate_rounds,
        "calls": len(issued),
        "by_phase": dict(sorted(Counter(c.phase for c in issued).items())),
        "trace": [
            {"key": c.key, "reply": c.parsed} for c in sorted(done, key=lambda item: item.key)
        ],
        "minutes": render_markdown(state, config),
    }


async def compare() -> None:
    runs = [await exercise(n) for n in (0, 2)]
    print(json.dumps(runs, ensure_ascii=False, indent=2))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serve", action="store_true", help="Show the scripted demo on localhost")
    if not parser.parse_args().serve:
        asyncio.run(compare())
        return

    import uvicorn

    from council.web.server import create_app

    with TemporaryDirectory() as folder:
        app = create_app(
            data_dir=Path(folder),
            config=default_config(),
            adapter_builder=lambda cfg: adapters(cfg, delay=0.35),
        )
        print(QUESTION, "请选择 n1。")
        uvicorn.run(app, host="127.0.0.1", port=8765)


if __name__ == "__main__":
    main()
