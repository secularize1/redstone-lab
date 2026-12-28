const test = require('node:test');
const assert = require('node:assert/strict');
const PhysicalRedstone = require('../redstone-physical.js');
const {layout} = require('../minecraft.js');
const {compileCircuit} = require('../simulation.js');
const {node, wire} = require('./adder.js');

test('NOT primitive emits real redstone blocks without overlap', () => {
  const blocks = PhysicalRedstone.notGate(0, 64, 0);
  assert.equal(blocks.some(b => b.id === 'minecraft:redstone_torch'), true);
  assert.equal(blocks.some(b => b.id === 'minecraft:redstone_wire'), true);
  assert.equal(PhysicalRedstone.validateBlocks(blocks), true);
});

test('physical compiler accepts a verified linear INPUT-NOT-OUTPUT chain', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('N', 'NOT'), node('Y', 'OUTPUT')],
    [wire('A', 'N'), wire('N', 'Y')]);
  const plan = layout(circuit, {A: 0});
  const result = PhysicalRedstone.compile(plan);
  assert.equal(result.mode, 'physical-linear-v1');
  assert.ok(result.blocks.some(b => b.id === 'minecraft:lever'));
  assert.ok(result.blocks.some(b => b.id === 'minecraft:redstone_wire' && b.x === 0 && b.y === 1 && b.z === 0));
  assert.ok(result.blocks.some(b => b.id === 'minecraft:redstone_torch'));
  assert.ok(result.blocks.some(b => b.id === 'minecraft:redstone_lamp'));
  assert.equal(PhysicalRedstone.validateBlocks(result.blocks), true);
});

test('physical compiler rejects branching circuits instead of simulating them', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('B', 'INPUT'), node('G', 'XOR'), node('Y', 'OUTPUT'), node('Z', 'OUTPUT')],
    [wire('A', 'G'), wire('B', 'G', 'B'), wire('G', 'Y'), wire('A', 'Z')]);
  const plan = layout(circuit);
  assert.throws(() => PhysicalRedstone.compile(plan), /单线电路|一个上游|线性链路|双输入/);
});

test('physical compiler lowers a two-input OR through a torch inverter', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('B', 'INPUT'), node('G', 'OR'), node('Y', 'OUTPUT')],
    [wire('A', 'G'), wire('B', 'G', 'B'), wire('G', 'Y')]);
  const plan = layout(circuit, {A: 0, B: 1});
  const result = PhysicalRedstone.compile(plan);
  assert.equal(result.mode, 'physical-two-input-v1');
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_torch').length, 2);
  assert.ok(result.blocks.some(b => b.id === 'minecraft:redstone_lamp'));
  assert.equal(PhysicalRedstone.validateBlocks(result.blocks), true);
});

test('physical compiler lowers two-input AND and NAND with De Morgan wiring', () => {
  for (const type of ['AND', 'NAND']) {
    const circuit = compileCircuit([node('A', 'INPUT'), node('B', 'INPUT'), node('G', type), node('Y', 'OUTPUT')],
      [wire('A', 'G'), wire('B', 'G', 'B'), wire('G', 'Y')]);
    const result = PhysicalRedstone.compile(layout(circuit, {A: 1, B: 0}));
    assert.equal(result.mode, 'physical-demorgan-v1');
    assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_torch').length, type === 'NAND' ? 4 : 3);
    assert.ok(result.blocks.some(b => b.id === 'minecraft:redstone_lamp'));
    assert.equal(PhysicalRedstone.validateBlocks(result.blocks), true);
  }
});

test('physical compiler lowers XOR as four NOR gates', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('B', 'INPUT'), node('G', 'XOR'), node('Y', 'OUTPUT')],
    [wire('A', 'G'), wire('B', 'G', 'B'), wire('G', 'Y')]);
  const result = PhysicalRedstone.compile(layout(circuit, {A: 1, B: 0}));
  assert.equal(result.mode, 'physical-xor-nor-v1');
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_torch').length, 4);
  assert.ok(result.blocks.some(b => b.id === 'minecraft:redstone_lamp'));
  assert.equal(PhysicalRedstone.validateBlocks(result.blocks), true);
});

test('physical compiler lowers XNOR as XOR plus a real post-inverter', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('B', 'INPUT'), node('G', 'XNOR'), node('Y', 'OUTPUT')],
    [wire('A', 'G'), wire('B', 'G', 'B'), wire('G', 'Y')]);
  const result = PhysicalRedstone.compile(layout(circuit, {A: 1, B: 1}));
  assert.equal(result.mode, 'physical-xor-nor-postnot-v1');
  assert.ok(result.blocks.filter(b => b.id === 'minecraft:redstone_torch').length >= 5);
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_lamp').length, 1);
  assert.equal(PhysicalRedstone.validateStructure(result.blocks), true);
  assert.equal(PhysicalRedstone.validateElectricalContinuity(result.blocks), true);
});

test('physical compiler can invert an XNOR output with a second real torch stage', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('B', 'INPUT'), node('G', 'XNOR'), node('N', 'NOT'), node('Y', 'OUTPUT')],
    [wire('A', 'G'), wire('B', 'G', 'B'), wire('G', 'N'), wire('N', 'Y')]);
  const result = PhysicalRedstone.compile(layout(circuit, {A: 1, B: 1}));
  assert.equal(result.mode, 'physical-xor-nor-postnot-postnot-v1');
  assert.equal(PhysicalRedstone.validateElectricalContinuity(result.blocks), true);
});

test('physical structure validation rejects floating redstone components', () => {
  assert.throws(() => PhysicalRedstone.validateStructure([
    {x: 0, y: 1, z: 0, id: 'minecraft:redstone_wire', properties: {}}
  ]), /红石线缺少支撑/);
  assert.throws(() => PhysicalRedstone.validateStructure([
    {x: 0, y: 0, z: 0, id: 'minecraft:lever', properties: {face: 'wall', facing: 'north'}}
  ]), /拉杆缺少附着/);
});

test('physical compiler supports a primitive gate followed by NOT', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('B', 'INPUT'), node('G', 'OR'), node('N', 'NOT'), node('Y', 'OUTPUT')],
    [wire('A', 'G'), wire('B', 'G', 'B'), wire('G', 'N'), wire('N', 'Y')]);
  const result = PhysicalRedstone.compile(layout(circuit, {A: 1, B: 0}));
  assert.equal(result.mode, 'physical-two-input-postnot-v1');
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_torch').length, 3);
  assert.ok(result.blocks.some(b => b.id === 'minecraft:redstone_lamp'));
  assert.equal(PhysicalRedstone.validateStructure(result.blocks), true);
});

test('post-inverter output lamp preserves the evaluated initial signal', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('B', 'INPUT'), node('G', 'OR'), node('N', 'NOT'), node('Y', 'OUTPUT')],
    [wire('A', 'G'), wire('B', 'G', 'B'), wire('G', 'N'), wire('N', 'Y')]);
  const result = PhysicalRedstone.compile(layout(circuit, {A: 0, B: 0}));
  const lamp = result.blocks.find(b => b.id === 'minecraft:redstone_lamp');
  assert.equal(lamp.properties.lit, 'true');
});

test('physical DECODER2 module expands into four real output lanes', () => {
  const nodes = [node('A', 'INPUT'), node('B', 'INPUT'), node('D', 'DECODER2'), node('Y0', 'OUTPUT'), node('Y1', 'OUTPUT'), node('Y2', 'OUTPUT'), node('Y3', 'OUTPUT')];
  const wires = [wire('A', 'D'), wire('B', 'D', 'B')];
  for (let i = 0; i < 4; i++) wires.push({from: {id: 'D', kind: 'out', name: 'Y' + i}, to: {id: 'Y' + i, kind: 'in', name: 'A'}});
  const circuit = compileCircuit(nodes, wires);
  assert.deepEqual(circuit.issues, []);
  const result = PhysicalRedstone.compile(layout(circuit, {A: 1, B: 0}));
  assert.equal(result.mode, 'physical-decoder2-v1');
  assert.equal(result.blocks.filter(block => block.id === 'minecraft:redstone_lamp').length >= 4, true);
  assert.equal(PhysicalRedstone.validateElectricalContinuity(result.blocks), true);
});

test('physical MUX2 module expands into real gate circuitry', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('B', 'INPUT'), node('S', 'INPUT'), node('M', 'MUX2'), node('Y', 'OUTPUT')],
    [wire('A', 'M'), wire('B', 'M', 'B'), wire('S', 'M', 'S'), wire('M', 'Y')]);
  assert.deepEqual(circuit.issues, []);
  const result = PhysicalRedstone.compile(layout(circuit, {A: 1, B: 0, S: 0}));
  assert.equal(result.mode, 'physical-mux2-v1');
  assert.ok(result.blocks.some(block => block.id === 'minecraft:redstone_torch'));
  assert.ok(result.blocks.filter(block => block.id === 'minecraft:redstone_lamp').length >= 1);
  assert.equal(PhysicalRedstone.validateElectricalContinuity(result.blocks), true);
});

test('physical module catalog dispatches reusable adder modules', () => {
  assert.deepEqual(Object.keys(PhysicalRedstone.moduleCatalog), ['MUX2', 'DECODER2', 'HALF_ADDER', 'FULL_ADDER', 'RIPPLE_ADDER']);
  const circuit = compileCircuit([node('A', 'INPUT'), node('B', 'INPUT'), node('X', 'XOR'), node('C', 'AND'), node('S', 'OUTPUT'), node('K', 'OUTPUT')],
    [wire('A', 'X'), wire('B', 'X', 'B'), wire('A', 'C'), wire('B', 'C', 'B'), wire('X', 'S'), wire('C', 'K')]);
  const result = PhysicalRedstone.compileModule('HALF_ADDER', layout(circuit, {A: 1, B: 0}));
  assert.equal(result.mode, 'physical-half-adder-v1');
  assert.equal(PhysicalRedstone.validateElectricalContinuity(result.blocks), true);
  assert.throws(() => PhysicalRedstone.compileModule('UNKNOWN', layout(circuit)), /未知物理模块/);
});

test('physical compiler emits a shared-input half-adder layout', () => {
  const circuit = compileCircuit([
    node('A', 'INPUT'), node('B', 'INPUT'), node('S', 'XOR'), node('C', 'AND'),
    node('SUM', 'OUTPUT'), node('CARRY', 'OUTPUT')
  ], [wire('A', 'S'), wire('B', 'S', 'B'), wire('A', 'C'), wire('B', 'C', 'B'), wire('S', 'SUM'), wire('C', 'CARRY')]);
  const result = PhysicalRedstone.compile(layout(circuit, {A: 1, B: 0}));
  assert.equal(result.mode, 'physical-half-adder-v1');
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:lever').length, 2);
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_lamp').length, 2);
  assert.equal(PhysicalRedstone.validateStructure(result.blocks), true);
});

test('physical compiler emits a three-input full-adder layout', () => {
  const nodes = [node('A', 'INPUT'), node('B', 'INPUT'), node('Cin', 'INPUT'), node('XOR1', 'XOR'), node('XOR2', 'XOR'), node('AND1', 'AND'), node('AND2', 'AND'), node('OR', 'OR'), node('S', 'OUTPUT'), node('Cout', 'OUTPUT')];
  const wires = [wire('A', 'XOR1'), wire('B', 'XOR1', 'B'), wire('A', 'AND1'), wire('B', 'AND1', 'B'), wire('XOR1', 'XOR2'), wire('Cin', 'XOR2', 'B'), wire('XOR1', 'AND2'), wire('Cin', 'AND2', 'B'), wire('XOR2', 'S'), wire('AND1', 'OR'), wire('AND2', 'OR', 'B'), wire('OR', 'Cout')];
  const circuit = compileCircuit(nodes, wires);
  const result = PhysicalRedstone.compile(layout(circuit, {A: 1, B: 0, Cin: 1}));
  assert.equal(result.mode, 'physical-full-adder-v1');
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:lever').length, 3);
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_lamp').length, 2);
  assert.equal(PhysicalRedstone.validateStructure(result.blocks), true);
});

test('physical full-adder manifests preserve all eight initial truth-table outputs', () => {
  const nodes = [node('A', 'INPUT'), node('B', 'INPUT'), node('Cin', 'INPUT'), node('XOR1', 'XOR'), node('XOR2', 'XOR'), node('AND1', 'AND'), node('AND2', 'AND'), node('OR', 'OR'), node('S', 'OUTPUT'), node('Cout', 'OUTPUT')];
  const wires = [wire('A', 'XOR1'), wire('B', 'XOR1', 'B'), wire('A', 'AND1'), wire('B', 'AND1', 'B'), wire('XOR1', 'XOR2'), wire('Cin', 'XOR2', 'B'), wire('XOR1', 'AND2'), wire('Cin', 'AND2', 'B'), wire('XOR2', 'S'), wire('AND1', 'OR'), wire('AND2', 'OR', 'B'), wire('OR', 'Cout')];
  const circuit = compileCircuit(nodes, wires);
  for (let bits = 0; bits < 8; bits++) {
    const signals = {A: bits & 1 ? 1 : 0, B: bits & 2 ? 1 : 0, Cin: bits & 4 ? 1 : 0};
    const result = PhysicalRedstone.compile(layout(circuit, signals));
    const lamps = result.blocks.filter(b => b.id === 'minecraft:redstone_lamp');
    const expected = circuit.evaluate(signals);
    assert.equal(lamps.find(b => b.x === 56)?.properties.lit, String(Boolean(expected.S)));
    assert.equal(lamps.find(b => b.x === 87)?.properties.lit, String(Boolean(expected.Cout)));
  }
});

test('physical compiler emits the four-bit ripple-adder preset', () => {
  const nodes = [node('Cin', 'INPUT')], wires = [];
  const add = (id, type) => { nodes.push(node(id, type)); return id; };
  const connect = (a, b, pin = 'A') => wires.push(wire(a, b, pin));
  for (let i = 0; i < 4; i++) {
    add('A' + i, 'INPUT'); add('B' + i, 'INPUT');
    add('XOR' + i, 'XOR'); add('SUM' + i, 'XOR'); add('AND' + i + 'a', 'AND'); add('AND' + i + 'b', 'AND'); add('OR' + i, 'OR'); add('S' + i, 'OUTPUT');
    connect('A' + i, 'XOR' + i); connect('B' + i, 'XOR' + i, 'B'); connect('A' + i, 'AND' + i + 'a'); connect('B' + i, 'AND' + i + 'a', 'B');
    connect('XOR' + i, 'SUM' + i); connect(i ? 'OR' + (i - 1) : 'Cin', 'SUM' + i, 'B');
    connect('XOR' + i, 'AND' + i + 'b'); connect(i ? 'OR' + (i - 1) : 'Cin', 'AND' + i + 'b', 'B');
    connect('AND' + i + 'a', 'OR' + i); connect('AND' + i + 'b', 'OR' + i, 'B'); connect('SUM' + i, 'S' + i);
  }
  add('Cout', 'OUTPUT'); connect('OR3', 'Cout');
  const circuit = compileCircuit(nodes, wires);
  const result = PhysicalRedstone.compile(layout(circuit, Object.fromEntries(['Cin', ...Array.from({length: 4}, (_, i) => ['A' + i, 'B' + i]).flat()].map((id, i) => [id, i % 2]))));
  assert.equal(result.mode, 'physical-ripple-adder-v1');
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:lever').length, 9);
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_lamp').length, 5);
  assert.ok(result.blocks.some(b => b.id === 'minecraft:repeater'));
  assert.equal(PhysicalRedstone.validateStructure(result.blocks), true);
});


test('physical compiler recognizes editor-generated IDs by stable node labels', () => {
  const nodes = [{id: 'n0', type: 'INPUT', name: 'Cin'}], wires = [];
  const ids = {Cin: 'n0'};
  let next = 1;
  const add = (name, type) => { const id = 'n' + next++; nodes.push({id, type, name}); ids[name] = id; return id; };
  const connect = (from, to, pin = 'A') => wires.push(wire(ids[from], ids[to], pin));
  for (let i = 0; i < 4; i++) {
    add('A' + i, 'INPUT'); add('B' + i, 'INPUT'); add('XOR' + i, 'XOR'); add('SUM' + i, 'XOR');
    add('AND' + i + 'a', 'AND'); add('AND' + i + 'b', 'AND'); add('OR' + i, 'OR'); add('S' + i, 'OUTPUT');
    connect('A' + i, 'XOR' + i); connect('B' + i, 'XOR' + i, 'B');
    connect('A' + i, 'AND' + i + 'a'); connect('B' + i, 'AND' + i + 'a', 'B');
    connect('XOR' + i, 'SUM' + i); connect('XOR' + i, 'AND' + i + 'b');
    connect(i ? 'OR' + (i - 1) : 'Cin', 'SUM' + i, 'B'); connect(i ? 'OR' + (i - 1) : 'Cin', 'AND' + i + 'b', 'B');
    connect('AND' + i + 'a', 'OR' + i); connect('AND' + i + 'b', 'OR' + i, 'B'); connect('SUM' + i, 'S' + i);
  }
  add('Cout', 'OUTPUT'); connect('OR3', 'Cout');
  const circuit = compileCircuit(nodes, wires);
  const result = PhysicalRedstone.compile(layout(circuit));
  assert.equal(result.mode, 'physical-ripple-adder-v1');
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_lamp').length, 5);
});

test('physical compiler builds a multi-level XOR chain from real gate tiles', () => {
  const nodes = [node('A', 'INPUT'), node('B', 'INPUT'), node('C', 'INPUT'), node('G1', 'XOR'), node('G2', 'XOR'), node('Y', 'OUTPUT')];
  const wires = [wire('A', 'G1'), wire('B', 'G1', 'B'), wire('G1', 'G2'), wire('C', 'G2', 'B'), wire('G2', 'Y')];
  const circuit = compileCircuit(nodes, wires);
  const result = PhysicalRedstone.compile(layout(circuit, {A: 1, B: 0, C: 1}));
  assert.equal(result.mode, 'physical-serial-chain-v1');
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_torch').length, 8);
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_lamp').length, 2);
  assert.equal(PhysicalRedstone.validateStructure(result.blocks), true);
});

test('physical compiler supports a NOT tile inside a longer serial chain', () => {
  const nodes = [node('A', 'INPUT'), node('B', 'INPUT'), node('C', 'INPUT'), node('X', 'XOR'), node('N', 'NOT'), node('G', 'AND'), node('Y', 'OUTPUT')];
  const wires = [wire('A', 'X'), wire('B', 'X', 'B'), wire('X', 'N'), wire('N', 'G'), wire('C', 'G', 'B'), wire('G', 'Y')];
  const circuit = compileCircuit(nodes, wires);
  const result = PhysicalRedstone.compile(layout(circuit, {A: 1, B: 0, C: 1}));
  assert.equal(result.mode, 'physical-serial-chain-v1');
  assert.equal(PhysicalRedstone.validateStructure(result.blocks), true);
});

test('physical compiler builds a branched expression tree with real interconnects', () => {
  const nodes = ['A', 'B', 'C', 'D'].map(id => node(id, 'INPUT'));
  nodes.push(node('G1', 'AND'), node('G2', 'AND'), node('G3', 'OR'), node('Y', 'OUTPUT'));
  const wires = [wire('A', 'G1'), wire('B', 'G1', 'B'), wire('C', 'G2'), wire('D', 'G2', 'B'), wire('G1', 'G3'), wire('G2', 'G3', 'B'), wire('G3', 'Y')];
  const circuit = compileCircuit(nodes, wires);
  const result = PhysicalRedstone.compile(layout(circuit, {A: 1, B: 1, C: 0, D: 1}));
  assert.equal(result.mode, 'physical-expression-tree-v1');
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:lever').length, 4);
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_lamp').length, 3);
  assert.equal(PhysicalRedstone.validateStructure(result.blocks), true);
});

test('physical compiler fans one input signal into two real branches', () => {
  const nodes = [node('A', 'INPUT'), node('B', 'INPUT'), node('C', 'INPUT'), node('G1', 'AND'), node('G2', 'AND'), node('G3', 'OR'), node('Y', 'OUTPUT')];
  const wires = [wire('A', 'G1'), wire('B', 'G1', 'B'), wire('A', 'G2'), wire('C', 'G2', 'B'), wire('G1', 'G3'), wire('G2', 'G3', 'B'), wire('G3', 'Y')];
  const result = PhysicalRedstone.compile(layout(compileCircuit(nodes, wires), {A: 1, B: 1, C: 0}));
  assert.equal(result.mode, 'physical-expression-tree-v1');
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:lever').length, 3);
  assert.equal(PhysicalRedstone.validateStructure(result.blocks), true);
});

test('physical branch buses insert repeaters before dust loses power', () => {
  const nodes = ['A', 'B', 'C', 'D', 'E', 'X1', 'X2', 'G2', 'G', 'Y'].map((id, i) => node(id, ['INPUT', 'INPUT', 'INPUT', 'INPUT', 'INPUT', 'XOR', 'XOR', 'AND', 'OR', 'OUTPUT'][i]));
  const wires = [wire('A', 'X1'), wire('B', 'X1', 'B'), wire('X1', 'X2'), wire('C', 'X2', 'B'), wire('D', 'G2'), wire('E', 'G2', 'B'), wire('X2', 'G'), wire('G2', 'G', 'B'), wire('G', 'Y')];
  const result = PhysicalRedstone.compile(layout(compileCircuit(nodes, wires), {A: 1, B: 0, C: 1, D: 0, E: 1}));
  assert.equal(result.mode, 'physical-expression-tree-v1');
  assert.ok(result.blocks.some(b => b.id === 'minecraft:repeater'));
  assert.equal(PhysicalRedstone.validateStructure(result.blocks), true);
});

test('physical compiler places independent outputs as an output bank', () => {
  const nodes = [node('A', 'INPUT'), node('B', 'INPUT'), node('C', 'INPUT'), node('D', 'INPUT'), node('G1', 'AND'), node('G2', 'XOR'), node('Y1', 'OUTPUT'), node('Y2', 'OUTPUT')];
  const wires = [wire('A', 'G1'), wire('B', 'G1', 'B'), wire('C', 'G2'), wire('D', 'G2', 'B'), wire('G1', 'Y1'), wire('G2', 'Y2')];
  const result = PhysicalRedstone.compile(layout(compileCircuit(nodes, wires), {A: 1, B: 1, C: 1, D: 0}));
  assert.equal(result.mode, 'physical-output-bank-v1');
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:lever').length, 4);
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_lamp').length, 2);
  assert.equal(PhysicalRedstone.validateStructure(result.blocks), true);
});

test('physical output banks expand shared roots into separate real redstone lanes', () => {
  const nodes = [node('A', 'INPUT'), node('B', 'INPUT'), node('G', 'AND'), node('Y1', 'OUTPUT'), node('Y2', 'OUTPUT')];
  const wires = [wire('A', 'G'), wire('B', 'G', 'B'), wire('G', 'Y1'), wire('G', 'Y2')];
  const result = PhysicalRedstone.compile(layout(compileCircuit(nodes, wires), {A: 1, B: 1}));
  assert.equal(result.mode, 'physical-output-bank-v1');
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_lamp').length, 2);
  assert.equal(PhysicalRedstone.validateElectricalContinuity(result.blocks), true);
});

test('physical output banks expand a shared intermediate gate without simulating it', () => {
  const nodes = ['A', 'B', 'C', 'D'].map(id => node(id, 'INPUT'));
  nodes.push(node('G1', 'AND'), node('G2', 'OR'), node('G3', 'XOR'), node('Y1', 'OUTPUT'), node('Y2', 'OUTPUT'));
  const wires = [wire('A', 'G1'), wire('B', 'G1', 'B'), wire('G1', 'G2'), wire('C', 'G2', 'B'), wire('G1', 'G3'), wire('D', 'G3', 'B'), wire('G2', 'Y1'), wire('G3', 'Y2')];
  const result = PhysicalRedstone.compile(layout(compileCircuit(nodes, wires), {A: 1, B: 1, C: 0, D: 1}));
  assert.equal(result.mode, 'physical-output-bank-v1');
  assert.ok(result.blocks.filter(b => b.id === 'minecraft:redstone_lamp').length >= 2);
  assert.ok(result.blocks.filter(b => b.id === 'minecraft:repeater').length > 0);
  assert.equal(PhysicalRedstone.validateElectricalContinuity(result.blocks), true);
});

test('electrical continuity validation rejects isolated dust and incomplete repeaters', () => {
  assert.throws(() => PhysicalRedstone.validateElectricalContinuity([
    {x: 0, y: 1, z: 0, id: 'minecraft:redstone_wire', properties: {}},
  ]), /孤立红石粉/);
  assert.throws(() => PhysicalRedstone.validateElectricalContinuity([
    {x: 0, y: 0, z: 0, id: 'minecraft:smooth_stone', properties: {}},
    {x: 0, y: 1, z: 0, id: 'minecraft:repeater', properties: {facing: 'east'}},
    {x: 1, y: 0, z: 0, id: 'minecraft:smooth_stone', properties: {}},
  ]), /中继器缺少/);
});

test('physical compiler scales the ripple-adder layout to eight bits', () => {
  const nodes = [node('Cin', 'INPUT')], wires = [];
  const add = (id, type) => nodes.push(node(id, type));
  const connect = (a, b, pin = 'A') => wires.push(wire(a, b, pin));
  for (let i = 0; i < 8; i++) {
    add('A' + i, 'INPUT'); add('B' + i, 'INPUT'); add('XOR' + i, 'XOR'); add('SUM' + i, 'XOR');
    add('AND' + i + 'a', 'AND'); add('AND' + i + 'b', 'AND'); add('OR' + i, 'OR'); add('S' + i, 'OUTPUT');
    connect('A' + i, 'XOR' + i); connect('B' + i, 'XOR' + i, 'B');
    connect('A' + i, 'AND' + i + 'a'); connect('B' + i, 'AND' + i + 'a', 'B');
    connect('XOR' + i, 'SUM' + i); connect('XOR' + i, 'AND' + i + 'b');
    connect(i ? 'OR' + (i - 1) : 'Cin', 'SUM' + i, 'B'); connect(i ? 'OR' + (i - 1) : 'Cin', 'AND' + i + 'b', 'B');
    connect('AND' + i + 'a', 'OR' + i); connect('AND' + i + 'b', 'OR' + i, 'B'); connect('SUM' + i, 'S' + i);
  }
  add('Cout', 'OUTPUT'); connect('OR7', 'Cout');
  const result = PhysicalRedstone.compile(layout(compileCircuit(nodes, wires)));
  assert.equal(result.mode, 'physical-ripple-adder-v1');
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_lamp').length, 9);
  assert.equal(PhysicalRedstone.validateStructure(result.blocks), true);
});

test('physical compiler scales the ripple-adder layout to sixteen bits', () => {
  const nodes = [node('Cin', 'INPUT')], wires = [];
  const add = (id, type) => nodes.push(node(id, type));
  const connect = (a, b, pin = 'A') => wires.push(wire(a, b, pin));
  for (let i = 0; i < 16; i++) {
    add('A' + i, 'INPUT'); add('B' + i, 'INPUT'); add('XOR' + i, 'XOR'); add('SUM' + i, 'XOR');
    add('AND' + i + 'a', 'AND'); add('AND' + i + 'b', 'AND'); add('OR' + i, 'OR'); add('S' + i, 'OUTPUT');
    connect('A' + i, 'XOR' + i); connect('B' + i, 'XOR' + i, 'B');
    connect('A' + i, 'AND' + i + 'a'); connect('B' + i, 'AND' + i + 'a', 'B');
    connect('XOR' + i, 'SUM' + i); connect('XOR' + i, 'AND' + i + 'b');
    connect(i ? 'OR' + (i - 1) : 'Cin', 'SUM' + i, 'B'); connect(i ? 'OR' + (i - 1) : 'Cin', 'AND' + i + 'b', 'B');
    connect('AND' + i + 'a', 'OR' + i); connect('AND' + i + 'b', 'OR' + i, 'B'); connect('SUM' + i, 'S' + i);
  }
  add('Cout', 'OUTPUT'); connect('OR15', 'Cout');
  const result = PhysicalRedstone.compile(layout(compileCircuit(nodes, wires)));
  assert.equal(result.mode, 'physical-ripple-adder-v1');
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:redstone_lamp').length, 17);
  assert.equal(PhysicalRedstone.validateElectricalContinuity(result.blocks), true);
  const circuit = compileCircuit(nodes,wires);
  const stacked = layout(circuit,{},'stacked');
  const linear = layout(circuit,{},'linear');
  assert.notEqual(stacked.namespace,linear.namespace);
  const flat = PhysicalRedstone.compile(linear);
  assert.equal(Math.max(...flat.blocks.map(b=>b.x)),1587);
  assert.equal(PhysicalRedstone.validateElectricalContinuity(flat.blocks),true);
  assert.deepEqual(result.floors,{count:16,pitch:5});
  assert.equal(Math.max(...result.blocks.map(b=>b.x)),87);
  assert.equal(Math.max(...result.blocks.map(b=>b.y)),76);
  const normalized = PhysicalRedstone.normalizeBlocks(result.blocks);
  const cells = new Map(normalized.map(b=>[[b.x,b.y,b.z].join(),b]));
  for (let i=0;i<15;i++) {
    const y = 5*i+1;
    const at = (x,dy,z) => cells.get([x,y+dy,z].join());
    assert.equal(at(86,0,2).properties.facing,'north');
    assert.equal(at(38,5,6).properties.facing,'south');
    for (let d=0;d<5;d++) assert.equal(at(77-d,d,13).properties.west,'up');
    for (const x of [80,68,56,44])
      assert.equal(at(x,x>77?0:5,13).properties.facing,'east');
    assert.equal(at(38,5,4).properties.south,'side');
  }
});

test('physical output banks share one real input lever across outputs', () => {
  const nodes = [node('A', 'INPUT'), node('B', 'INPUT'), node('C', 'INPUT'), node('G1', 'AND'), node('G2', 'OR'), node('Y1', 'OUTPUT'), node('Y2', 'OUTPUT')];
  const wires = [wire('A', 'G1'), wire('B', 'G1', 'B'), wire('A', 'G2'), wire('C', 'G2', 'B'), wire('G1', 'Y1'), wire('G2', 'Y2')];
  const result = PhysicalRedstone.compile(layout(compileCircuit(nodes, wires), {A: 1, B: 1, C: 0}));
  assert.equal(result.mode, 'physical-output-bank-v1');
  assert.equal(result.blocks.filter(b => b.id === 'minecraft:lever').length, 3);
  assert.equal(PhysicalRedstone.validateStructure(result.blocks), true);
});
