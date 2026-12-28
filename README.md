# Redstone Lab

Redstone Lab is an interactive logic-circuit learning and Minecraft redstone automation project.

## Trace a signal

Open [the workbench](index.html) in a modern browser. Simulation runs locally without a server or API key.

1. Choose **半加器** (half adder) and click the truth-table row with both inputs set to 1.
2. Click **C = 1** in the output panel. The canvas locates the carry output and highlights the AND gate and its two input wires. The sum is **S = 0**.
3. Switch either input to 0. The carry drops to 0 and the sum becomes 1. Click any gate to inspect its inputs, or press **Esc** to clear the trace.

Teal indicates 1, blue indicates 0 and a dashed orange wire indicates an unknown value (`?`). Unconnected inputs and feedback loops affect only their downstream branches. See **验证信息** for the affected ports or loop path. The simulator models combinational logic without propagation delays.

Truth tables show up to 512 rows at a time. Saved `.rsl.json` projects retain input switch positions. Older projects without saved inputs start with all switches off.

## Export to Minecraft Java Edition 1.20.1

Choose **导出到 Minecraft** after connecting the circuit. Each panel supports up to 32 inputs and outputs combined and 512 modules including the ports. Fix any errors under **验证信息** before downloading.

Click an input to change its starting value. For a browser preview with vanilla lever and lamp models, use **选择游戏 JAR** to select your 1.20.1 client JAR. The browser reads models and textures locally. Both ZIP exports work without the JAR and include no game assets.

### Start a new world

Choose **新建存档**, name the world and click **下载存档 ZIP**. Extract the entire folder into your game instance's `saves` directory so that `level.dat` is directly inside the new world folder. Avoid merging with another save. On first entry, the panel appears four blocks south of spawn in a peaceful, superflat Creative world.

### Add a panel to an existing world

1. **Exit the world and back up its folder.** Choose **已有存档** and click **下载数据包 ZIP**. Put the unopened ZIP in `saves/<world>/datapacks/`. Installing the pack alone places no blocks.
2. Enter the Overworld with command permissions. Face south (`+Z`) and allow space for the dimensions shown in the workbench. The panel center is four blocks south of your position.
3. Copy the **预览** command into chat. Vanilla block and text displays show the layout for 200 game ticks (about 10 seconds). Stay in place and run **放置** to build. Both commands check for clear space, loaded chunks and players in the way.
4. Flip a lever over a cyan base and watch the lamps over the orange bases. With both half-adder inputs on, the carry lamp **C** lights and the sum lamp **S** stays off.

Each pack ID supports one panel per world. Editing the circuit or changing initial inputs can change the ID. Use the commands matching the downloaded ZIP filename. To move or remove a panel, stand within 96 blocks and run **撤销**. If a block check fails, load the entire panel and restore any altered blocks before retrying. After successful removal, you can place it elsewhere or exit the world and remove the ZIP.

**Keep the data pack installed while using the panel.** The default mode evaluates logic gates with scoreboard commands and drives real redstone lamps. An opt-in physical mode exports a real linear INPUT -> NOT -> OUTPUT chain and two-input AND/OR/NAND/NOR/XOR layouts and a shared-input half-adder with levers, dust, torches, and lamps. Physical export also supports composed MUX2 and DECODER2 nodes: named ports are expanded into primitive gates and routed using separate signal buses and elevated crossings (see [physical export notes](docs_PHYSICAL_REDSTONE.md)). Unsupported topologies and oversized layouts are rejected explicitly. **高级选项** retains the JSON and HTTP bridge for custom integrations.

## Logic core

- Boolean gates (NOT, AND, OR, XOR, NAND, NOR)
- Half-adder and full-adder modules
- Parameterized ripple-carry adders
- Combinational circuit evaluation and exhaustive truth tables
- Boolean expression compilation
- Circuit validation
- Versioned JSON project files
- FastAPI endpoints for development and integrations

## Development

The legacy `frontend/index.html` redirects to the root workbench. Serve the repository root when using a static server. The exporter in `minecraft.js` uses the simulator's evaluation order. `minecraft-archive.js` handles ZIP files and the world's `level.dat`.

Run the browser logic and export tests from the repository root with Node.js.

```bash
node --test
```

Install the test dependencies and run the Python suite.

```bash
pip install -e ".[test]"
python -m pytest
```

To start the optional web API, run the following commands.

```bash
pip install -e ".[web]"
uvicorn redstone_lab.api:app --reload
```
