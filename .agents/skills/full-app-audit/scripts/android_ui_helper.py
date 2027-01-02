#!/usr/bin/env python3
"""Optional UTF-8-safe Android UI hierarchy summarizer and bounds coordinate picker.

Requires Python 3.8+ standard library only. Reads local uiautomator XML dumps without
network access or shell execution. Safe on Windows/macOS/Linux including non-ASCII UI text.
"""

import argparse
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import List, Optional, Tuple

INTERACTIVE_ATTRS = ("clickable", "long-clickable", "scrollable", "focusable")
STATE_ATTRS = ("checked", "selected", "enabled")
BOUNDS_RE = re.compile(r"^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$")


def clean_text(value: Optional[str]) -> str:
    if not value:
        return ""
    return re.sub(r"\s+", " ", value).strip()


def parse_hierarchy(xml_path: Path) -> ET.Element:
    raw = xml_path.read_text(encoding="utf-8", errors="replace")
    start_idx = raw.find("<hierarchy")
    end_marker = "</hierarchy>"
    end_idx = raw.rfind(end_marker)
    if end_idx == -1:
        raise ValueError("Closing </hierarchy> tag not found in UI dump.")
    trimmed = raw[start_idx if start_idx != -1 else 0 : end_idx + len(end_marker)]
    return ET.fromstring(trimmed)


def simplify_class(value: str) -> str:
    return value.split(".")[-1] if value else ""


def simplify_res_id(value: str) -> str:
    if ":id/" in value:
        prefix, rest = value.split(":id/", 1)
        if prefix and prefix != "android":
            return "id/" + rest
    return value


def parse_bounds(bounds: str) -> Optional[Tuple[int, int, int, int]]:
    match = BOUNDS_RE.match(bounds.strip())
    if not match:
        return None
    x1, y1, x2, y2 = (int(g) for g in match.groups())
    return (x1, y1, x2, y2)


def is_interactive(node: ET.Element) -> bool:
    return any(node.attrib.get(attr) == "true" for attr in INTERACTIVE_ATTRS)


def has_label(node: ET.Element) -> bool:
    return bool(
        clean_text(node.attrib.get("text"))
        or clean_text(node.attrib.get("content-desc"))
        or clean_text(node.attrib.get("resource-id"))
    )


def format_node(node: ET.Element) -> str:
    parts = [simplify_class(node.attrib.get("class", ""))]
    res_id = simplify_res_id(node.attrib.get("resource-id", ""))
    text = clean_text(node.attrib.get("text"))
    desc = clean_text(node.attrib.get("content-desc"))
    if res_id:
        parts.append(f"id={res_id}")
    if text:
        parts.append(f'text="{text}"')
    if desc:
        parts.append(f'desc="{desc}"')
    flags = [a for a in INTERACTIVE_ATTRS + STATE_ATTRS if node.attrib.get(a) == "true"]
    if flags:
        parts.append("flags=" + ",".join(flags))
    bounds = node.attrib.get("bounds", "")
    if bounds:
        parts.append(f"bounds={bounds}")
    return " ".join(p for p in parts if p)


def build_summary_lines(node: ET.Element, depth: int, max_depth: int) -> List[str]:
    if depth > max_depth:
        return []
    keep = has_label(node) or is_interactive(node)
    next_depth = depth + 1 if keep else depth
    lines: List[str] = []
    if keep:
        lines.append(("  " * depth) + format_node(node))
    for child in node:
        lines.extend(build_summary_lines(child, next_depth, max_depth))
    return lines


def cmd_summarize(args: argparse.Namespace) -> int:
    root = parse_hierarchy(Path(args.xml_path))
    lines: List[str] = []
    for child in root:
        lines.extend(build_summary_lines(child, 0, args.max_depth))
    output = "\n".join(lines) + "\n"
    if args.out:
        Path(args.out).write_text(output, encoding="utf-8")
        print(f"Wrote {len(lines)} lines to {args.out}")
    else:
        sys.stdout.write(output)
    return 0


def cmd_pick(args: argparse.Namespace) -> int:
    root = parse_hierarchy(Path(args.xml_path))
    query = clean_text(args.query)
    q_lower = query.lower()
    matches: List[Tuple[int, int, str, str]] = []

    for elem in root.iter():
        text = clean_text(elem.attrib.get("text"))
        desc = clean_text(elem.attrib.get("content-desc"))
        res_id = simplify_res_id(elem.attrib.get("resource-id", ""))
        candidates = (text, desc, res_id)
        if args.contains:
            hit = any(q_lower in c.lower() for c in candidates if c)
        else:
            hit = any(c == query for c in candidates if c)
        if not hit:
            continue
        parsed = parse_bounds(elem.attrib.get("bounds", ""))
        if not parsed:
            continue
        x1, y1, x2, y2 = parsed
        cx = (x1 + x2) // 2
        cy = (y1 + y2) // 2
        matches.append((cx, cy, elem.attrib.get("bounds", ""), format_node(elem)))

    if not matches:
        print(f"Error: no UI node matched query '{query}'", file=sys.stderr)
        return 2

    if args.all:
        for cx, cy, bounds, desc_str in matches:
            print(f"{cx} {cy}\t{bounds}\t{desc_str}")
        return 0

    cx, cy, _, _ = matches[0]
    print(f"{cx} {cy}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="UTF-8-safe Android uiautomator XML summarizer and coordinate picker."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_sum = sub.add_parser("summarize", help="Summarize interactive/labeled nodes from UI dump XML.")
    p_sum.add_argument("xml_path", help="Path to uiautomator XML dump.")
    p_sum.add_argument("--out", default="", help="Optional output text file path.")
    p_sum.add_argument("--max-depth", type=int, default=20, help="Maximum hierarchy depth (default: 20).")
    p_sum.set_defaults(func=cmd_summarize)

    p_pick = sub.add_parser("pick", help="Find node by text/content-desc/resource-id and output center 'x y'.")
    p_pick.add_argument("xml_path", help="Path to uiautomator XML dump.")
    p_pick.add_argument("--query", required=True, help="Exact (or --contains) text, content-desc, or id/name.")
    p_pick.add_argument("--contains", action="store_true", help="Case-insensitive substring match.")
    p_pick.add_argument("--all", action="store_true", help="Print all matching nodes with bounds.")
    p_pick.set_defaults(func=cmd_pick)

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    try:
        return args.func(args)
    except (OSError, ValueError, ET.ParseError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
