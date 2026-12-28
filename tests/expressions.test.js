const test = require('node:test');
const assert = require('node:assert/strict');
const {synthesize} = require('../expressions.js');
const {compileCircuit} = require('../simulation.js');

function check(text, expected) {
  const graph = synthesize(text);
  const circuit = compileCircuit(graph.nodes,graph.wires);
  assert.deepEqual(circuit.issues, []);
  for (let row = 0; row < 2 ** circuit.inputs.length; row++) {
    const signals = {}, args = {};
    circuit.inputs.forEach(({name,id},i) => signals[id] = args[name] = (row >> i) & 1);
    const values = circuit.evaluate(signals);
    const actual = Object.fromEntries(circuit.outputs.map(n => [n.name,values[n.id]]));
    assert.deepEqual(actual,expected(args));
  }
  return graph;
}

test('full adder shares reversed XOR across outputs', () => {
  const graph = check('S = A ^ B ^ Cin\nCout = A & B | Cin & (B ^ A)', ({A,B,Cin}) => {
    const sum = A+B+Cin;
    return {S:sum%2,Cout:sum>>1};
  });
  assert.equal(graph.reused,1);
  assert.equal(graph.nodes.length,10);
});

test('bare expressions, precedence and nested selectors', () => {
  check(' !A | B ^ C & D ', ({A,B,C,D}) => ({Y:(1-A) | (B ^ (C & D))}));
  check('X = S ? A : T ? B : C\nZ = S ? B : A', ({S,T,A,B,C}) =>
    ({X:S?A:T?B:C,Z:S?B:A}));
});

test('invalid formulas report the affected line', () => {
  for (const line of ['S = B','X = (A','X = A ? B','X = A + B','X = !','A']) {
    assert.throws(() => synthesize('S = A\n'+line), /第 2 行/);
  }
  assert.throws(() => synthesize('A' + ' & A'.repeat(511)), /512/);
});
