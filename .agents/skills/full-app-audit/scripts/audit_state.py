#!/usr/bin/env python3
"""Optional zero-dependency helper for managing full-app-audit run state and validating reports.

Requires Python 3.8+ standard library only. Never required to run the skill; if Python is
unavailable, agents perform the same JSON/JSONL/Markdown operations directly.
"""

import argparse
import datetime
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

VALID_CATEGORIES = {"보안", "기능", "UX", "성능", "안정성"}
VALID_SEVERITIES = {"Critical", "High", "Medium", "Low"}
VALID_STATUSES = {"재현 확인", "코드 근거 확인", "의심", "미검증", "refuted", "duplicate"}
VALID_PRIORITIES = {"P0", "P1", "P2", "P3"}

REQUIRED_FINDING_FIELDS = [
    "분류",
    "심각도 및 판단 근거",
    "상태",
    "발생 조건과 재현 방법",
    "관련 파일",
    "실제 사용자에게 미치는 영향",
    "확인 가능한 증거",
    "개선 방안 및 수정 우선순위",
]

REQUIRED_REPORT_SECTIONS = [
    "전체 요약",
    "출시를 막는 치명적인 결함",
    "우선순위별 개선 목록",
    "상세 발견 사항",
    "미검증 영역",
]


def utc_now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_json(path: Path) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def save_json(path: Path, data: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def cmd_init(args: argparse.Namespace) -> int:
    run_dir = Path(args.run_dir).resolve()
    run_dir.mkdir(parents=True, exist_ok=True)
    (run_dir / "evidence").mkdir(parents=True, exist_ok=True)

    state_path = run_dir / "state.json"
    if state_path.exists() and not args.force:
        print(f"Audit state already exists (resume mode): {state_path}")
        return 0

    template_path = Path(__file__).resolve().parent.parent / "templates" / "audit-state.json"
    if template_path.exists():
        state = load_json(template_path)
    else:
        state = {"schema_version": "1.0", "reviewed_files": {}, "phases": {}, "domains": {}}

    now = utc_now()
    state["audit_id"] = args.audit_id or run_dir.name
    state["created_at"] = now
    state["updated_at"] = now
    state["target_root"] = str(Path(args.target).resolve())
    state["mode"] = args.mode
    state["scope_notes"] = args.scope or ""
    state["current_phase"] = "phase_0_preflight"

    save_json(state_path, state)

    ledger_path = run_dir / "03-findings-ledger.jsonl"
    if not ledger_path.exists():
        ledger_path.write_text("", encoding="utf-8")

    print(f"Initialized audit workspace: {run_dir}")
    print(f"  state:  {state_path}")
    print(f"  ledger: {ledger_path}")
    print(f"  evidence dir: {run_dir / 'evidence'}")
    return 0


def cmd_status(args: argparse.Namespace) -> int:
    run_dir = Path(args.run_dir).resolve()
    state_path = run_dir / "state.json"
    if not state_path.exists():
        print(f"Error: state.json not found in {run_dir}", file=sys.stderr)
        return 2

    state = load_json(state_path)
    ledger_path = run_dir / "03-findings-ledger.jsonl"
    counts: Dict[str, int] = {}
    total = 0
    if ledger_path.exists():
        for line in ledger_path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line:
                continue
            total += 1
            try:
                item = json.loads(line)
                st = str(item.get("status", "unknown"))
                counts[st] = counts.get(st, 0) + 1
            except json.JSONDecodeError:
                counts["invalid_json"] = counts.get("invalid_json", 0) + 1

    print(f"Audit ID: {state.get('audit_id')}")
    print(f"Mode: {state.get('mode')} | Current Phase: {state.get('current_phase')}")
    print(f"Target: {state.get('target_root')}")
    print(f"Reviewed files cached: {len(state.get('reviewed_files', {}))}")
    print(f"Ledger entries: {total} ({counts})")
    print("Phases:")
    for k, v in state.get("phases", {}).items():
        print(f"  - {k}: {v}")
    print("Domains:")
    for k, v in state.get("domains", {}).items():
        if isinstance(v, dict):
            print(f"  - {k}: {v.get('status')} ({v.get('reason', '')})")
    return 0


def cmd_record_file(args: argparse.Namespace) -> int:
    run_dir = Path(args.run_dir).resolve()
    state_path = run_dir / "state.json"
    if not state_path.exists():
        print(f"Error: state.json not found in {run_dir}", file=sys.stderr)
        return 2

    target_file = Path(args.file_path)
    if not target_file.exists() or not target_file.is_file():
        print(f"Error: file not found: {target_file}", file=sys.stderr)
        return 2

    state = load_json(state_path)
    reviewed = state.setdefault("reviewed_files", {})
    key = str(args.key or target_file.as_posix())
    file_hash = sha256_file(target_file)
    prev = reviewed.get(key)
    unchanged = isinstance(prev, dict) and prev.get("sha256") == file_hash

    reviewed[key] = {
        "sha256": file_hash,
        "phase": args.phase,
        "summary": args.summary,
        "reviewed_at": utc_now(),
    }
    state["updated_at"] = utc_now()
    save_json(state_path, state)
    print(f"Recorded {key} (sha256={file_hash[:12]}, unchanged={unchanged})")
    return 0


def cmd_add_finding(args: argparse.Namespace) -> int:
    run_dir = Path(args.run_dir).resolve()
    ledger_path = run_dir / "03-findings-ledger.jsonl"
    if not run_dir.exists():
        print(f"Error: run_dir not found: {run_dir}", file=sys.stderr)
        return 2

    if args.category not in VALID_CATEGORIES:
        print(f"Error: invalid category '{args.category}'. Allowed: {sorted(VALID_CATEGORIES)}", file=sys.stderr)
        return 2
    if args.severity not in VALID_SEVERITIES:
        print(f"Error: invalid severity '{args.severity}'. Allowed: {sorted(VALID_SEVERITIES)}", file=sys.stderr)
        return 2
    if args.status not in VALID_STATUSES:
        print(f"Error: invalid status '{args.status}'. Allowed: {sorted(VALID_STATUSES)}", file=sys.stderr)
        return 2
    if args.priority not in VALID_PRIORITIES:
        print(f"Error: invalid priority '{args.priority}'. Allowed: {sorted(VALID_PRIORITIES)}", file=sys.stderr)
        return 2

    existing_ids: Set[str] = set()
    if ledger_path.exists():
        for line in ledger_path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                try:
                    existing_ids.add(str(json.loads(line).get("id", "")))
                except json.JSONDecodeError:
                    pass

    if args.id in existing_ids and not args.allow_update:
        print(f"Error: duplicate finding ID '{args.id}'. Use --allow-update to append a status revision.", file=sys.stderr)
        return 2

    record = {
        "id": args.id,
        "title": args.title,
        "category": args.category,
        "severity": args.severity,
        "priority": args.priority,
        "status": args.status,
        "location": args.location,
        "impact": args.impact or "",
        "evidence": args.evidence or "",
        "counterevidence": args.counterevidence or "",
        "proof_gap": args.proof_gap or "",
        "recorded_at": utc_now(),
    }
    with ledger_path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(record, ensure_ascii=False) + "\n")

    print(f"Appended finding {args.id} ({args.status}) to {ledger_path}")
    return 0


def cmd_validate_report(args: argparse.Namespace) -> int:
    report_path = Path(args.report_path)
    if not report_path.exists():
        print(f"Error: report not found: {report_path}", file=sys.stderr)
        return 2

    text = report_path.read_text(encoding="utf-8")
    errors: List[str] = []
    warnings: List[str] = []

    for sec in REQUIRED_REPORT_SECTIONS:
        if sec not in text:
            errors.append(f"Missing required report section: '{sec}'")

    heading_pattern = re.compile(r"^###\s+\[([A-Z]+-\d+)\]\s+(.+)$", re.MULTILINE)
    matches = list(heading_pattern.finditer(text))
    seen_ids: Set[str] = set()

    if not matches:
        warnings.append("No detailed finding blocks matching '### [ID] Title' found (valid only if 0 defects).")

    for idx, match in enumerate(matches):
        fid = match.group(1)
        if fid in seen_ids:
            errors.append(f"Duplicate finding ID in report: {fid}")
        seen_ids.add(fid)

        start = match.end()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(text)
        block = text[start:end]

        for field in REQUIRED_FINDING_FIELDS:
            if field not in block:
                errors.append(f"Finding {fid} missing required field marker: '{field}'")

    for w in warnings:
        print(f"WARN: {w}")
    for e in errors:
        print(f"ERROR: {e}")

    if errors:
        print(f"Report validation FAILED ({len(errors)} error(s), {len(seen_ids)} finding(s) checked).")
        return 1

    print(f"Report validation PASSED ({len(seen_ids)} finding(s) checked).")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Optional state, ledger, and report validator for full-app-audit."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_init = sub.add_parser("init", help="Initialize an isolated .audit-runs/<run-id> workspace.")
    p_init.add_argument("run_dir", help="Path to audit workspace directory.")
    p_init.add_argument("--target", default=".", help="Target project root path.")
    p_init.add_argument("--audit-id", default="", help="Optional custom audit ID.")
    p_init.add_argument("--mode", choices=["full", "scoped"], default="full", help="Audit mode.")
    p_init.add_argument("--scope", default="", help="Scoped audit notes.")
    p_init.add_argument("--force", action="store_true", help="Overwrite existing state.json.")
    p_init.set_defaults(func=cmd_init)

    p_status = sub.add_parser("status", help="Print compact resume status from state.json and ledger.")
    p_status.add_argument("run_dir", help="Path to audit workspace directory.")
    p_status.set_defaults(func=cmd_status)

    p_rec = sub.add_parser("record-file", help="Hash and cache a reviewed file to prevent duplicate reading.")
    p_rec.add_argument("run_dir", help="Path to audit workspace directory.")
    p_rec.add_argument("file_path", help="Path to the reviewed file.")
    p_rec.add_argument("--phase", required=True, help="Phase identifier (e.g., phase_1_context).")
    p_rec.add_argument("--summary", required=True, help="One-line review summary.")
    p_rec.add_argument("--key", default="", help="Optional repo-relative key.")
    p_rec.set_defaults(func=cmd_record_file)

    p_add = sub.add_parser("add-finding", help="Append a structured finding to 03-findings-ledger.jsonl.")
    p_add.add_argument("run_dir", help="Path to audit workspace directory.")
    p_add.add_argument("--id", required=True, help="Stable finding ID (e.g., SEC-001).")
    p_add.add_argument("--title", required=True, help="Finding title.")
    p_add.add_argument("--category", required=True, help="보안|기능|UX|성능|안정성")
    p_add.add_argument("--severity", required=True, help="Critical|High|Medium|Low")
    p_add.add_argument("--priority", required=True, help="P0|P1|P2|P3")
    p_add.add_argument("--status", required=True, help="재현 확인|코드 근거 확인|의심|미검증|refuted|duplicate")
    p_add.add_argument("--location", required=True, help="file:line (function)")
    p_add.add_argument("--impact", default="", help="User impact summary.")
    p_add.add_argument("--evidence", default="", help="Evidence path or summary.")
    p_add.add_argument("--counterevidence", default="", help="Checked counterevidence.")
    p_add.add_argument("--proof-gap", default="", help="Remaining proof gap if any.")
    p_add.add_argument("--allow-update", action="store_true", help="Allow appending updated status for existing ID.")
    p_add.set_defaults(func=cmd_add_finding)

    p_val = sub.add_parser("validate-report", help="Validate 06-final-report.md sections and 9 required fields.")
    p_val.add_argument("report_path", help="Path to final report Markdown file.")
    p_val.set_defaults(func=cmd_validate_report)

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
