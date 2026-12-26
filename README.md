# Redstone Lab

Redstone Lab is an interactive logic-circuit learning and Minecraft redstone automation project.

## Current status

The logic core is ready for frontend integration. It includes:

- Boolean gates: NOT, AND, OR, XOR, NAND, NOR
- Half-adder and full-adder modules
- Parameterized ripple-carry adders
- Combinational circuit evaluation and exhaustive truth tables
- Boolean expression compilation
- Circuit validation
- Versioned JSON project files
- FastAPI endpoints for development and integrations

The browser workbench is being built on top of the same circuit model. Its first integrated release will include a canvas editor, live simulation, truth-table inspection, reusable presets, undo/redo, project import/export, and Minecraft export preparation.

## Development

Python tests can be run with:

```bash
pip install -e ".[test]"
python -m pytest
```

The web API can be started with:

```bash
pip install -e ".[web]"
uvicorn redstone_lab.api:app --reload
```

The logic representation remains independent from Minecraft block coordinates. This lets us validate a circuit before rendering a redstone layout.
