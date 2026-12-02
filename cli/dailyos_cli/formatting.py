"""Terminal and machine-readable output."""

import json
import shutil
import sys
import unicodedata


COLUMNS = {
    "Tasks": ("title", "status", "due_at", "id"),
    "Projects": ("name", "color_hex", "id"),
    "Tags": ("name", "color_hex", "id"),
    "Habits": ("name", "target_count", "id"),
    "Sessions": ("started_at", "status", "actual_seconds", "id"),
    "Tools": ("name", "description"),
    "Days": ("date", "lunar", "holiday_name", "workday_mark"),
}


def _label(key: str) -> str:
    return key.replace("_", " ").capitalize()


def _cell(value: object) -> str:
    if value is None:
        return "–"
    if not isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    return "".join(char if char.isprintable() else repr(char)[1:-1] for char in value)


def _width(text: str) -> int:
    return sum(2 if unicodedata.east_asian_width(char) in "FW" else 1
               for char in text if not unicodedata.combining(char))


def _fit(text: str, width: int) -> str:
    if _width(text) <= width:
        return text
    end = 0
    used = 0
    for char in text:
        used += _width(char)
        if used >= width:
            break
        end += 1
    return text[:end] + "…"


def _table(name: str, items: list[dict]) -> str:
    if not items:
        return f"{name} (0)"
    keys = [key for key in COLUMNS[name] if any(key in item for item in items)]
    if not keys:
        return _cell(items)
    rows = [[_label(key) for key in keys], *[[_cell(item.get(key)) for key in keys] for item in items]]
    widths = [max(_width(value) for value in column) for column in zip(*rows)]
    screen = shutil.get_terminal_size().columns
    # Keep IDs intact so they can be copied into the next command.
    for index, key in enumerate(keys):
        if key in {"title", "description", "name"} and (name, key) != ("Tools", "name"):
            available = screen - (sum(widths) - widths[index]) - 2 * (len(keys) - 1)
            widths[index] = min(widths[index], max(12 if key != "name" else 32, available))

    def line(row: list[str]) -> str:
        values = [_fit(value, width) for value, width in zip(row, widths)]
        return "  ".join(value + " " * (width - _width(value))
                         for value, width in zip(values, widths)).rstrip()

    return "\n".join([f"{name} ({len(items)})", *(line(row) for row in rows)])


def format_human(value: object, table: str | None = None) -> str:
    if isinstance(value, list) and table and all(isinstance(item, dict) for item in value):
        return _table(table, value)
    if isinstance(value, dict) and value:
        labels = [(_label(key), item) for key, item in value.items()]
        width = max(map(len, (label for label, _ in labels)))
        lines = []
        for label, item in labels:
            if label in COLUMNS and isinstance(item, list) and all(isinstance(entry, dict) for entry in item):
                lines.append(_table(label, item))
            else:
                lines.append(f"{label:<{width}}  {_cell(item)}")
        return "\n".join(lines)
    return _cell(value)


def print_result(value: object, *, json_output: bool, table: str | None = None) -> None:
    if json_output:
        output = json.dumps(value, ensure_ascii=False, indent=2) + "\n"
        stdout = sys.stdout
        if getattr(stdout, "buffer", None) is not None and stdout.encoding != "utf-8":
            stdout.flush()
            stdout.buffer.write(output.encode("utf-8"))
        else:
            stdout.write(output)
    else:
        output = format_human(value, table)
        try:
            print(output)
        except UnicodeEncodeError:
            encoding = sys.stdout.encoding or "utf-8"
            print(output.encode(encoding, errors="backslashreplace").decode(encoding))
