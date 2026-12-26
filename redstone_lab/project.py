import json
from pathlib import Path
from .circuit import Circuit

PROJECT_FORMAT = "redstone-lab.project.v1"


def make_project(circuit: Circuit, name: str = "Untitled Circuit") -> dict:
    return {
        "format": PROJECT_FORMAT,
        "name": name,
        "circuit": circuit.to_dict(),
    }


def save_project(circuit: Circuit, path: str | Path, name: str = "Untitled Circuit") -> None:
    destination = Path(path)
    destination.write_text(
        json.dumps(make_project(circuit, name), indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


def load_project(path: str | Path) -> tuple[str, Circuit]:
    source = Path(path)
    data = json.loads(source.read_text(encoding="utf-8"))
    if data.get("format") != PROJECT_FORMAT:
        raise ValueError(f"Unsupported project format: {data.get('format')}")
    if not isinstance(data.get("name"), str) or not data["name"].strip():
        raise ValueError("Project name must be a non-empty string")
    return data["name"], Circuit.from_dict(data["circuit"])
