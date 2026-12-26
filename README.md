# Redstone Lab

Redstone Lab is a logic-circuit learning and Minecraft redstone automation project.

The first milestone is a stable, Minecraft-independent circuit core. It models gates and reusable modules, evaluates circuits, and generates exhaustive truth tables. Minecraft layout/export and the interactive web UI will build on this core.

## Current scope

- Boolean gates: NOT, AND, OR, XOR, NAND, NOR
- Reusable half-adder and full-adder modules
- Combinational circuit evaluation
- Exhaustive truth-table generation
- Structural validation for missing inputs and cycles

## Development

```bash
python -m pytest
```

The project deliberately keeps the logic representation independent from Minecraft block coordinates. This allows the simulator and tests to validate a circuit before a future renderer exports redstone blocks.
