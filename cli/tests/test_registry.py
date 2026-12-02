import ast
import re
from pathlib import Path


REPOSITORY = Path(__file__).resolve().parents[2]
DAILY_TOOL_NAME = re.compile(r"daily_[a-z][a-z0-9_]*")


def registered_daily_tools() -> list[str]:
    path = REPOSITORY / "backend" / "app" / "mcp_server" / "tools" / "daily.py"
    module = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    registry = next(
        node
        for node in module.body
        if isinstance(node, ast.FunctionDef) and node.name == "register_daily_tools"
    )
    return [
        node.name
        for node in registry.body
        if isinstance(node, ast.AsyncFunctionDef)
        and any(ast.unparse(decorator) == "mcp.tool()" for decorator in node.decorator_list)
    ]


def test_open_source_registry_has_38_distinct_daily_tools():
    names = registered_daily_tools()

    assert len(names) == len(set(names)) == 38
    assert all(DAILY_TOOL_NAME.fullmatch(name) for name in names)


def test_every_cli_tool_literal_is_registered():
    referenced = set()
    for path in (REPOSITORY / "cli" / "dailyos_cli").rglob("*.py"):
        module = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        referenced.update(
            node.value
            for node in ast.walk(module)
            if isinstance(node, ast.Constant)
            and isinstance(node.value, str)
            and DAILY_TOOL_NAME.fullmatch(node.value)
        )

    assert referenced
    assert referenced <= set(registered_daily_tools())
