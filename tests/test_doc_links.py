"""Check Markdown paths, embedded images and heading fragments without network access."""

from __future__ import annotations

import re
from pathlib import Path
from urllib.parse import unquote, urlsplit

from markdown_it import MarkdownIt

ROOT = Path(__file__).resolve().parents[1]


def scan(path: Path) -> tuple[set[str], list[str]]:
    tokens = MarkdownIt("commonmark").enable("table").parse(path.read_text(encoding="utf-8"))
    anchors: set[str] = set()
    links: list[str] = []
    for i, token in enumerate(tokens):
        if token.type != "inline":
            continue
        children = token.children or []
        if i and tokens[i - 1].type == "heading_open":
            title = "".join(c.content for c in children if c.type in {"text", "code_inline"})
            base = re.sub(r"[^\w -]", "", title.lower()).replace(" ", "-")
            anchor = base
            suffix = 0
            while anchor in anchors:
                suffix += 1
                anchor = f"{base}-{suffix}"
            anchors.add(anchor)
        for child in children:
            if child.type in {"link_open", "image"}:
                attr = "src" if child.type == "image" else "href"
                links.append(str(child.attrGet(attr) or ""))
    return anchors, links


def broken_links(root: Path) -> list[str]:
    sources = [*root.glob("*.md"), *(root / "docs").rglob("*.md")]
    docs = {p: scan(p) for p in sorted(sources)}
    broken = []
    for source, (_, links) in docs.items():
        for href in links:
            url = urlsplit(href)
            if url.scheme or url.netloc:
                continue
            path = unquote(url.path)
            base = root if path.startswith("/") else source.parent
            target = (base / path.lstrip("/")).resolve() if path else source
            fragment = unquote(url.fragment)
            if not target.is_relative_to(root) or not target.exists() or not href:
                broken.append(f"{source.relative_to(root)} -> {href}")
            elif fragment and target in docs and fragment not in docs[target][0]:
                broken.append(f"{source.relative_to(root)} -> {href} (missing heading)")
    return broken


def test_local_documentation_links() -> None:
    errors = broken_links(ROOT)
    assert not errors, "\n".join(errors)


def test_checker_catches_broken_links_and_ignores_code(tmp_path: Path) -> None:
    (tmp_path / "docs").mkdir()
    (tmp_path / "docs" / "guide.md").write_text("# 步骤\n## 步骤\n", encoding="utf-8")
    (tmp_path / "README.md").write_text(
        "[ok](docs/guide.md#步骤-1) `![skip](example.png)`\n"
        "[file](lost.md) ![image](lost.png) [heading](docs/guide.md#missing)\n",
        encoding="utf-8",
    )
    assert broken_links(tmp_path) == [
        "README.md -> lost.md",
        "README.md -> lost.png",
        "README.md -> docs/guide.md#missing (missing heading)",
    ]
