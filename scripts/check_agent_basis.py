#!/usr/bin/env python3
# fmt: off
"""Check this project's copy of the shared AI rules from agent-basis.

The agent-basis sync copies this file into every project as
scripts/check_agent_basis.py; change it in upliftsecurity/agent-basis only.
The sync replaces it whole, so the "fmt: off" line above keeps ruff and
black from reformatting it: a project's format check passes as it is.

It prints one line per problem and exits 1, or exits 0 when everything
matches. It reads only files in the project and needs no network.

Usage: python scripts/check_agent_basis.py [--root PROJECT_DIR]
"""

from __future__ import annotations

import argparse
import difflib
import hashlib
import json
import posixpath
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

START_PREFIX = "<!-- agent-basis:start"
END_PREFIX = "<!-- agent-basis:end"
START_RE = re.compile(r"<!-- agent-basis:start version=(\d+) sha256=([0-9a-f]{64}) -->")
END_LINE = "<!-- agent-basis:end -->"
START_SHAPE = "<!-- agent-basis:start version=N sha256=<64 hex digits> -->"

# A shared rule is an unindented list item that opens with its name as a
# bold label, colon inside the bold: "- **Best fix, not quickest:** ...".
# Exceptions entries name rules with the same label.
LABEL_RE = re.compile(r"[-*+] \*\*(.+?):\*\*")
LIST_ITEM_RE = re.compile(r"[-*+]\s")
WHY_RE = re.compile(r"\bWhy:\s*(\S.*)?", re.DOTALL)
HEADING_RE = re.compile(r"(#{1,6})\s+(.*?)\s*#*\s*$")
FENCE_RE = re.compile(r"(`{3,}|~{3,})")
# An unindented line that opens its own Markdown block: a numbered item, a
# quote, a fence, a heading, HTML, or a thematic break. It never continues
# the list item above it.
BLOCK_START_RE = re.compile(
    r"\d{1,9}[.)](\s|$)|>|`{3,}|~{3,}|#{1,6}(\s|$)|<|(?P<rule>[-*_])[ \t]*((?P=rule)[ \t]*){2,}$"
)
DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")
# A doc AGENTS.md names: a path from the project's top folder that ends in
# .md, as in docs/agent-rules/20-db.md. A path inside a URL isn't one.
DOC_PATH_RE = re.compile(r"(?<![\w./-])((?:[\w.-]+/)*[\w.-]+\.md)(?![\w/-]|\.\w)")
# A Markdown link, [text](target): only its target names a doc.
LINK_RE = re.compile(r"\[[^\]]*\]\(\s*<?([^\s)>]*)>?[^)]*\)")
# A CLAUDE.md line that imports a file: @path, alone or as a list item.
IMPORT_RE = re.compile(r"[ \t]*(?:[-*+][ \t]+)?@(\S+)[ \t]*")

SECTION_NAMES = ("This project", "Always read", "Read before", "Exceptions")
RULES_DIR = "docs/agent-rules"
MEMORY_DIR = "docs/agent-memory"


def normalize(text: str) -> str:
    """Line endings to LF, so a CRLF checkout fingerprints like an LF one."""
    return text.replace("\r\n", "\n")


def fingerprint(body: str) -> str:
    return hashlib.sha256(normalize(body).encode("utf-8")).hexdigest()


def start_marker(version: int, body: str) -> str:
    return f"<!-- agent-basis:start version={version} sha256={fingerprint(body)} -->"


@dataclass
class Block:
    """Where the shared block sits in one file, or why it can't be found.

    Line numbers index the LF-normalized file split into lines. body is the
    text between the marker lines, ending with a newline when not empty.
    """

    problems: list[str] = field(default_factory=list)
    start: int = -1
    end: int = -1
    version: int = 0
    recorded_sha: str = ""
    body: str = ""

    @property
    def found(self) -> bool:
        return not self.problems

    @property
    def edited(self) -> bool:
        return self.found and fingerprint(self.body) != self.recorded_sha


def file_lines(text: str) -> list[str]:
    """text's lines with LF endings and no byte-order mark; indexes are line numbers - 1."""
    text = normalize(text)
    if text.startswith("﻿"):
        text = text[1:]
    return text.split("\n")


def find_block(text: str, label: str) -> Block:
    """Locate the one marked block in text; label names the file in problems."""
    lines = file_lines(text)
    starts = [i for i, line in enumerate(lines) if line.strip().startswith(START_PREFIX)]
    ends = [i for i, line in enumerate(lines) if line.strip().startswith(END_PREFIX)]
    block = Block()
    for kind, found in (("start", starts), ("end", ends)):
        if not found:
            block.problems.append(f"{label}: the agent-basis {kind} marker is missing.")
        elif len(found) > 1:
            where = ", ".join(str(i + 1) for i in found)
            block.problems.append(
                f"{label}: the agent-basis {kind} marker appears {len(found)} times "
                f"(lines {where}); keep exactly one."
            )
    if block.problems:
        return block
    block.start, block.end = starts[0], ends[0]
    match = START_RE.fullmatch(lines[block.start].strip())
    if not match:
        block.problems.append(
            f"{label} line {block.start + 1}: the agent-basis start marker is malformed; "
            f"it must read {START_SHAPE}."
        )
    if lines[block.end].strip() != END_LINE:
        block.problems.append(
            f"{label} line {block.end + 1}: the agent-basis end marker is malformed; "
            f"it must read {END_LINE}."
        )
    if block.end < block.start:
        block.problems.append(
            f"{label}: the agent-basis end marker comes before the start marker."
        )
    if block.problems:
        return block
    block.version = int(match.group(1))
    block.recorded_sha = match.group(2)
    inner = lines[block.start + 1 : block.end]
    block.body = "".join(line + "\n" for line in inner)
    return block


def rule_names(body: str) -> list[str]:
    """Names of the shared rules in a block body, in order."""
    names = []
    for line in normalize(body).split("\n"):
        match = LABEL_RE.match(line)
        if match:
            names.append(collapse(match.group(1)))
    return names


def collapse(name: str) -> str:
    return " ".join(name.split())


def outside_block_lines(text: str, block: Block) -> list[str]:
    """The file's lines with the shared block's lines blanked, so indexes still match the file."""
    lines = file_lines(text)
    if block.found:
        lines[block.start : block.end + 1] = [""] * (block.end + 1 - block.start)
    return lines


def sections(lines: list[str]) -> dict[str, list[int]]:
    """Indexes of each named section's body lines; headings inside code fences don't count.

    A section runs to the next heading of its level or higher. A name used
    for two headings gets both bodies.
    """
    found: dict[str, list[int]] = {}
    current: list[int] | None = None
    current_level = 0
    fence = ""
    for index, line in enumerate(lines):
        stripped = line.strip()
        fence_match = FENCE_RE.match(stripped)
        if fence:
            if fence_match and fence_match.group(1)[0] == fence[0] and len(fence_match.group(1)) >= len(fence):
                fence = ""
            if current is not None:
                current.append(index)
            continue
        if fence_match:
            fence = fence_match.group(1)
            if current is not None:
                current.append(index)
            continue
        heading = HEADING_RE.match(line)
        if heading:
            level = len(heading.group(1))
            title = heading.group(2)
            if title in SECTION_NAMES:
                current = found.setdefault(title, [])
                current_level = level
                continue
            if current is not None and level <= current_level:
                current = None
        if current is not None:
            current.append(index)
    return found


@dataclass
class Entry:
    """One Exceptions entry: lines start to end (exclusive), and its text on one line."""

    start: int
    end: int
    parts: list[str]

    @property
    def text(self) -> str:
        return " ".join(self.parts)


def exception_entries(lines: list[str], indexes: list[int]) -> tuple[list[Entry], list[int]]:
    """Split the Exceptions section into list items and anything else.

    An item is an unindented "- " line with the lines that continue it:
    indented ones, or unindented ones with no blank line before them that
    don't open a block of their own. Returns the items and the first line of
    each stretch of other text.
    """
    entries: list[Entry] = []
    strays: list[int] = []
    current: Entry | None = None
    in_stray = False
    previous_blank = True
    fence = ""
    for index in indexes:
        line = lines[index]
        fence_match = FENCE_RE.match(line)
        if fence:
            # Everything up to the closing fence belongs to the fence.
            if fence_match and fence_match.group(1)[0] == fence[0] and len(fence_match.group(1)) >= len(fence):
                fence = ""
            continue
        if fence_match:
            # An unindented fence opens a block of its own, never part of an entry.
            fence = fence_match.group(1)
            if not in_stray:
                strays.append(index)
            in_stray = True
            current = None
            previous_blank = False
            continue
        if not line.strip():
            previous_blank = True
            in_stray = False
            continue
        if LIST_ITEM_RE.match(line):
            current = Entry(index, index + 1, [line.strip()])
            entries.append(current)
            in_stray = False
        elif current is not None and (
            line[0] in " \t" or not (previous_blank or BLOCK_START_RE.match(line))
        ):
            current.parts.append(line.strip())
            current.end = index + 1
        else:
            if not in_stray:
                strays.append(index)
            in_stray = True
            current = None
        previous_blank = False
    return entries, strays


def check_exceptions(lines: list[str], indexes: list[int], known: list[str]) -> list[str]:
    problems = []
    known_set = set(known)
    entries, strays = exception_entries(lines, indexes)
    for index in strays:
        problems.append(
            f"AGENTS.md line {index + 1}, Exceptions: \"{shorten(lines[index])}\" isn't an "
            "entry; write each exception as - **<rule name>:** <what to do instead>. Why: <reason>"
        )
    for entry in entries:
        where = f"AGENTS.md line {entry.start + 1}, Exceptions:"
        label = LABEL_RE.match(entry.text)
        if not label:
            problems.append(
                f"{where} \"{shorten(lines[entry.start])}\" doesn't start with a shared "
                "rule's name in bold, as in - **<rule name>:** <what to do instead>. Why: <reason>"
            )
            continue
        name = collapse(label.group(1))
        if name not in known_set:
            close = difflib.get_close_matches(name, known, n=1)
            hint = f" Did you mean \"{close[0]}\"?" if close else ""
            problems.append(f"{where} \"{name}\" names no shared rule.{hint}")
        why = WHY_RE.search(entry.text[label.end() :])
        if not why or not why.group(1):
            problems.append(
                f"{where} the entry for \"{name}\" gives no reason; end it with Why: <reason>."
            )
    return problems


def shorten(line: str) -> str:
    line = line.strip()
    return line if len(line) <= 60 else line[:57] + "..."


def check_rule_docs(root: Path, lines: list[str], section_map: dict[str, list[int]]) -> list[str]:
    rules_dir = root / RULES_DIR
    if not rules_dir.is_dir():
        return []
    listed = "\n".join(
        lines[index]
        for index in section_map.get("Always read", []) + section_map.get("Read before", [])
    )
    problems = []
    for doc in sorted(rules_dir.rglob("*.md")):
        rel = doc.relative_to(root).as_posix()
        pattern = r"(?<![\w./-])" + re.escape(rel) + r"(?![\w/-])"
        if not re.search(pattern, listed):
            problems.append(
                f"{rel} is listed in neither Always read nor Read before in AGENTS.md; "
                "list it in one, so an AI knows when to read it."
            )
    return problems


def named_docs(lines: list[str], indexes: list[int]) -> list[tuple[int, str]]:
    """The doc paths named on the lines at indexes, each with its line's index, in order."""
    found = []
    for index in indexes:
        text = LINK_RE.sub(lambda link: f" {link.group(1)} ", lines[index])
        for path in DOC_PATH_RE.findall(text):
            if (index, path) not in found:
                found.append((index, path))
    return found


def check_named_docs(root: Path, lines: list[str], section_map: dict[str, list[int]]) -> list[str]:
    problems = []
    for section in ("Always read", "Read before"):
        for index, path in named_docs(lines, section_map.get(section, [])):
            where = f"AGENTS.md line {index + 1}, {section}:"
            rel = posixpath.normpath(path)
            # Never looked up: the checker reads only the project's files.
            if rel == ".." or rel.startswith("../"):
                problems.append(
                    f"{where} {path} is outside the project; name each doc by its path "
                    "from the project's top folder."
                )
            elif not (root / rel).is_file():
                problems.append(f"{where} {path} doesn't exist; fix the path, or remove it if the doc is gone.")
    return problems


def unfenced(lines: list[str]) -> list[tuple[int, str]]:
    """Each line outside fenced code blocks, with its index."""
    kept = []
    fence = ""
    for index, line in enumerate(lines):
        fence_match = FENCE_RE.match(line.strip())
        if fence:
            if fence_match and fence_match.group(1)[0] == fence[0] and len(fence_match.group(1)) >= len(fence):
                fence = ""
        elif fence_match:
            fence = fence_match.group(1)
        else:
            kept.append((index, line))
    return kept


def check_imports(always_read: list[str], claude_lines: list[str]) -> list[str]:
    """CLAUDE.md's @ lines are @AGENTS.md and one per Always read doc, and no others."""
    expected = {}
    for path in ["AGENTS.md", *always_read]:
        expected.setdefault(posixpath.normpath(path), path)
    imported = {}
    for index, line in unfenced(claude_lines):
        match = IMPORT_RE.fullmatch(line)
        if match:
            imported.setdefault(posixpath.normpath(match.group(1)), (index, match.group(1)))
    problems = []
    for key, path in expected.items():
        if key not in imported:
            problems.append(
                f"CLAUDE.md has no @{path} line; it needs one for AGENTS.md "
                "and one for each doc under Always read in AGENTS.md."
            )
    for key, (index, path) in imported.items():
        if key not in expected:
            problems.append(
                f"CLAUDE.md line {index + 1}: @{path} isn't listed under Always read in "
                "AGENTS.md; list it there, or remove the line."
            )
    return problems


def check_memory(root: Path) -> list[str]:
    memory_dir = root / MEMORY_DIR
    index_path = memory_dir / "INDEX.md"
    registry_path = memory_dir / "registry.json"
    registry_label = f"{MEMORY_DIR}/registry.json"
    problems = []
    for path in (index_path, registry_path):
        if not path.is_file():
            problems.append(f"{path.relative_to(root).as_posix()} is missing.")
    if not registry_path.is_file():
        return problems

    try:
        registry = json.loads(registry_path.read_text(encoding="utf-8-sig"))
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        return problems + [f"{registry_label} is not valid JSON: {exc}."]
    if not isinstance(registry, dict):
        return problems + [f"{registry_label} must be a JSON object."]

    if not isinstance(registry.get("version"), int):
        problems.append(f"{registry_label}: \"version\" must be an integer.")
    last_updated = registry.get("last_updated")
    if not isinstance(last_updated, str) or not DATE_RE.fullmatch(last_updated):
        problems.append(f"{registry_label}: \"last_updated\" must be a date, YYYY-MM-DD.")

    names: list[str] = []
    migrated_paths: set[str] = set()
    migrated = registry.get("migrated")
    if not isinstance(migrated, list):
        problems.append(f"{registry_label}: \"migrated\" must be a list.")
        migrated = []
    for entry in migrated:
        name = entry.get("name") if isinstance(entry, dict) else None
        path = entry.get("path") if isinstance(entry, dict) else None
        if not isinstance(name, str) or not name or not isinstance(path, str) or not path:
            problems.append(
                f"{registry_label}: each \"migrated\" entry needs a \"name\" and a "
                f"\"path\"; found {json.dumps(entry)}."
            )
            continue
        names.append(name)
        migrated_paths.add(Path(path).as_posix())
        if not (root / path).is_file():
            problems.append(f"{registry_label} lists {path} for \"{name}\", and that file doesn't exist.")

    pending = registry.get("pending")
    if not isinstance(pending, list):
        problems.append(f"{registry_label}: \"pending\" must be a list.")
        pending = []
    pending_names = set()
    for name in pending:
        if not isinstance(name, str) or not name:
            problems.append(f"{registry_label}: each \"pending\" entry must be a name; found {json.dumps(name)}.")
            continue
        names.append(name)
        pending_names.add(name)

    if memory_dir.is_dir():
        for note in sorted(memory_dir.glob("*.md")):
            if note.name == "INDEX.md":
                continue
            rel = note.relative_to(root).as_posix()
            if rel not in migrated_paths and note.stem not in pending_names:
                problems.append(
                    f"{rel} is in neither \"migrated\" nor \"pending\" in {registry_label}."
                )

    if index_path.is_file():
        try:
            index = index_path.read_text(encoding="utf-8-sig")
        except UnicodeDecodeError:
            return problems + [f"{MEMORY_DIR}/INDEX.md isn't UTF-8 text."]
        for name in names:
            if not re.search(r"(?<![\w-])" + re.escape(name) + r"(?![\w-])", index):
                problems.append(f"{MEMORY_DIR}/INDEX.md doesn't name the note \"{name}\".")
    return problems


def read(path: Path) -> str | None:
    if not path.is_file():
        return None
    # utf-8-sig drops a byte-order mark that some Windows editors add.
    return path.read_text(encoding="utf-8-sig")


def check(root: Path) -> list[str]:
    """Every problem in the project at root, one plain line each."""
    problems: list[str] = []
    texts = {}
    blocks = {}
    for label in ("AGENTS.md", "CLAUDE.md"):
        try:
            text = read(root / label)
        except UnicodeDecodeError:
            problems.append(f"{label} isn't UTF-8 text.")
            continue
        if text is None:
            problems.append(f"{label} is missing.")
            continue
        texts[label] = text
        block = find_block(text, label)
        blocks[label] = block
        problems.extend(block.problems)
        if block.edited:
            problems.append(
                f"{label}: the shared rules between the agent-basis markers were edited "
                "by hand. Change them in agent-basis and run its sync, or list an "
                "exception under Exceptions."
            )

    agents = texts.get("AGENTS.md")
    if agents is not None:
        lines = outside_block_lines(agents, blocks["AGENTS.md"])
        section_map = sections(lines)
        # Rule names come from both blocks. If either can't be read, its
        # marker problem is already reported and every name would look unknown.
        if all(label in blocks and blocks[label].found for label in ("AGENTS.md", "CLAUDE.md")):
            known = rule_names(blocks["AGENTS.md"].body) + rule_names(blocks["CLAUDE.md"].body)
            problems.extend(check_exceptions(lines, section_map.get("Exceptions", []), known))
        problems.extend(check_rule_docs(root, lines, section_map))
        problems.extend(check_named_docs(root, lines, section_map))
        claude = texts.get("CLAUDE.md")
        if claude is not None:
            always_read = [path for _, path in named_docs(lines, section_map.get("Always read", []))]
            problems.extend(check_imports(always_read, outside_block_lines(claude, blocks["CLAUDE.md"])))
    problems.extend(check_memory(root))
    return problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Check this project's copy of the shared AI rules from agent-basis."
    )
    parser.add_argument(
        "--root",
        type=Path,
        default=Path(__file__).resolve().parent.parent,
        help="the project's top folder (default: the folder above scripts/)",
    )
    args = parser.parse_args(argv)
    problems = check(args.root)
    for problem in problems:
        print(problem)
    if problems:
        return 1
    print("agent-basis check passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
