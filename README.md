# Redstone Lab

Redstone Lab is an interactive logic-circuit learning and Minecraft redstone automation project.

## Trace a signal

Open [the workbench](index.html) in a modern browser. Simulation runs locally without a server or API key.

1. Choose **半加器** (half adder) and click the truth-table row with both inputs set to 1.
2. Click **C = 1** in the output panel. The canvas locates the carry output and highlights the AND gate and its two input wires. The sum is **S = 0**.
3. Switch either input to 0. The carry drops to 0 and the sum becomes 1. Click any gate to inspect its inputs, or press **Esc** to clear the trace.

Teal indicates 1, blue indicates 0 and a dashed orange wire indicates an unknown value (`?`). Unconnected inputs and feedback loops affect only their downstream branches. See **验证信息** for the affected ports or loop path. The simulator models combinational logic without propagation delays.

Truth tables show up to 512 rows at a time. Saved `.rsl.json` projects retain input switch positions. Older projects without saved inputs start with all switches off.

## Logic core

The logic core is ready for frontend integration. It includes:

- Boolean gates: NOT, AND, OR, XOR, NAND, NOR
- Half-adder and full-adder modules
- Parameterized ripple-carry adders
- Combinational circuit evaluation and exhaustive truth tables
- Boolean expression compilation
- Circuit validation
- Versioned JSON project files
- FastAPI endpoints for development and integrations

## Development

The legacy `frontend/index.html` redirects to the root workbench. Edit the root `app.js`, `simulation.js` and `style.css`. Serve the repository root when using a static server. Run the simulator tests with Node.js 18 or later.

```bash
node --test tests/simulation.test.js
```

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
