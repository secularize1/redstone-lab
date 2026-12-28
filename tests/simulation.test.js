const test = require('node:test');
const assert = require('node:assert/strict');
const { compileCircuit } = require('../simulation.js');
const { node, wire, adder } = require('./adder.js');

test('all seven gate truth tables, including intermediate values', () => {
  const expected = {
    AND: '0001', OR: '0111', NOT: '1100', XOR: '0110', XNOR: '1001', NAND: '1110', NOR: '1000',
  };
  for (const [type, truth] of Object.entries(expected)) {
    const nodes = [node('Y', 'OUTPUT'), node('g', type), node('a', 'INPUT'), node('b', 'INPUT')];
    const wires = [wire('a', 'g'), wire('g', 'Y')];
    if (type !== 'NOT') wires.push(wire('b', 'g', 'B'));
    const circuit = compileCircuit(nodes, wires);
    assert.deepEqual(circuit.issues, []);
    for (let i = 0; i < 4; i++) {
      const signals = Object.freeze({ a: i >> 1, b: i & 1 });
      const values = circuit.evaluate(signals);
      assert.equal(values.g, Number(truth[i]), type);
      assert.equal(values.Y, values.g);
    }
  }
});

test('MUX2 selects A when S is zero and B when S is one', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('B', 'INPUT'), node('S', 'INPUT'), node('M', 'MUX2'), node('Y', 'OUTPUT')],
    [wire('A', 'M'), wire('B', 'M', 'B'), wire('S', 'M', 'S'), wire('M', 'Y')]);
  assert.deepEqual(circuit.issues, []);
  assert.equal(circuit.evaluate({A: 1, B: 0, S: 0}).Y, 1);
  assert.equal(circuit.evaluate({A: 1, B: 0, S: 1}).Y, 0);
});

test('DECODER2 exposes the selected one-hot output port', () => {
  const nodes = [node('A', 'INPUT'), node('B', 'INPUT'), node('D', 'DECODER2'), node('Y0', 'OUTPUT'), node('Y1', 'OUTPUT'), node('Y2', 'OUTPUT'), node('Y3', 'OUTPUT')];
  const wires = [wire('A', 'D'), wire('B', 'D', 'B')];
  for (let i = 0; i < 4; i++) wires.push({from: {id: 'D', kind: 'out', name: 'Y' + i}, to: {id: 'Y' + i, kind: 'in', name: 'A'}});
  const circuit = compileCircuit(nodes, wires);
  assert.deepEqual(circuit.issues, []);
  assert.deepEqual([0, 1, 2, 3].map(i => circuit.evaluate({A: 1, B: 0})['Y' + i]), [0, 0, 1, 0]);
});

test('four-bit ripple-carry adder covers all 512 input combinations', () => {
  const {nodes, wires} = adder();
  const circuit = compileCircuit(nodes, wires);
  assert.deepEqual(circuit.issues, []);
  assert.deepEqual(circuit.inputs.map(n => n.id), ['Cin', 'A0', 'B0', 'A1', 'B1', 'A2', 'B2', 'A3', 'B3']);
  assert.deepEqual(circuit.outputs.map(n => n.id), ['S0', 'S1', 'S2', 'S3', 'Cout']);
  for (let i = 0; i < 512; i++) {
    const signals = { Cin: i >> 8 };
    for (let bit = 0; bit < 4; bit++) {
      signals['A' + bit] = (i >> bit) & 1;
      signals['B' + bit] = (i >> (bit + 4)) & 1;
    }
    const result = circuit.evaluate(signals);
    const sum = circuit.outputs.reduce((value, n, bit) => value + result[n.id] * 2 ** bit, 0);
    assert.equal(sum, (i & 15) + ((i >> 4) & 15) + signals.Cin);
  }
});

test('unconnected pins only invalidate the affected branch', () => {
  const circuit = compileCircuit(
    [node('x', 'INPUT'), node('g', 'AND'), node('bad', 'OUTPUT'), node('ok', 'OUTPUT')],
    [wire('x', 'g'), wire('g', 'bad'), wire('x', 'ok')],
  );
  assert.deepEqual(circuit.issues, ['AND g 的输入 B 未连接']);
  assert.deepEqual({ ...circuit.evaluate() }, { x: 0, g: null, bad: null, ok: 0 });
  assert.equal(circuit.evaluate({ x: 1 }).ok, 1);
});

test('cycle diagnostics exclude downstream nodes and allow independent outputs', () => {
  const circuit = compileCircuit(
    [node('bad', 'OUTPUT'), node('a', 'NOT'), node('b', 'NOT'), node('x', 'INPUT'), node('ok', 'OUTPUT')],
    [wire('a', 'b'), wire('b', 'a'), wire('a', 'bad'), wire('x', 'ok')],
  );
  assert.deepEqual(circuit.issues, ['检测到组合逻辑环路：a → b → a']);
  assert.deepEqual({ ...circuit.evaluate({ x: 1 }) }, { x: 1, a: null, b: null, bad: null, ok: 1 });
});

test('a self-loop is unknown and missing input/output nodes are reported', () => {
  const circuit = compileCircuit([node('g', 'NOT')], [wire('g', 'g')]);
  assert.deepEqual(circuit.issues, ['缺少输入端', '缺少输出端', '检测到组合逻辑环路：g → g']);
  assert.equal(circuit.evaluate().g, null);
});

test('duplicate and invalid wires are diagnosed once per error', () => {
  const nodes = [node('x', 'INPUT'), node('y', 'OUTPUT')];
  const good = wire('x', 'y');
  const duplicate = compileCircuit(nodes, [good, good, good]);
  assert.deepEqual(duplicate.issues, ['OUTPUT y 的输入 A 重复接线']);
  assert.equal(duplicate.evaluate({ x: 1 }).y, null);

  const invalid = compileCircuit(nodes, [wire('absent', 'y'), wire('y', 'x')]);
  assert.equal(invalid.issues.length, 2);
  assert.match(invalid.issues[0], /无效输出 absent.Y/);
  assert.match(invalid.issues[1], /x.A 不是有效的输入端口/);
  assert.equal(invalid.evaluate().y, null);
});
