from __future__ import annotations

import ast
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP_DIR = ROOT / "app"
PYPROJECT = ROOT / "pyproject.toml"

# Import root module name (normalized) -> distribution name when the two differ
# from plain underscore/hyphen normalization.
IMPORT_DIST_ALIASES = {
    "jwt": "pyjwt",
    "chinese-calendar": "chinesecalendar",
    "pil": "pillow",
    "pillow-avif": "pillow-avif-plugin",
}


def _norm(name: str) -> str:
    return name.lower().replace("_", "-")


def _strip_spec(spec: str) -> str:
    spec = spec.split(";", 1)[0].split("[", 1)[0]
    for sep in "><=!~":
        spec = spec.split(sep, 1)[0]
    return spec.strip()


def _declared_dists() -> tuple[set[str], set[str]]:
    with PYPROJECT.open("rb") as handle:
        meta = tomllib.load(handle)
    project = meta["project"]
    base = {_norm(_strip_spec(spec)) for spec in project["dependencies"]}
    dev = {
        _norm(_strip_spec(spec))
        for spec in project.get("optional-dependencies", {}).get("dev", [])
    }
    return base, dev


def _app_import_roots() -> list[str]:
    roots: set[str] = set()
    for py_file in APP_DIR.rglob("*.py"):
        tree = ast.parse(py_file.read_text(encoding="utf-8"))
        for statement in tree.body:  # module level only; skip imports inside functions
            for node in ast.walk(statement):
                if isinstance(node, ast.Import):
                    roots.update(alias.name.split(".")[0] for alias in node.names)
                elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                    roots.add(node.module.split(".")[0])
    stdlib = set(sys.stdlib_module_names)
    return sorted(root for root in roots if root not in stdlib and root != "app")


def test_app_top_level_imports_are_declared_in_base_dependencies():
    base, _ = _declared_dists()
    missing: list[str] = []
    for root in _app_import_roots():
        dist = IMPORT_DIST_ALIASES.get(_norm(root), _norm(root))
        if dist not in base:
            missing.append(f"{root} (distribution {dist})")
    assert not missing, f"app 顶层第三方 import 未声明在基础 dependencies: {missing}"


def test_runtime_packages_are_not_left_in_dev_extra():
    _, dev = _declared_dists()
    assert "aiosqlite" not in dev
