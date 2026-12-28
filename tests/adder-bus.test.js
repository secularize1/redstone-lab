const test = require('node:test');
const assert = require('node:assert/strict');
const bus = require('../adder-bus.js');
const {compileCircuit} = require('../simulation.js');
const physical = require('../redstone-physical.js');
const {layout} = require('../minecraft.js');

function simulate(graph,words) {
  const circuit = compileCircuit(graph.nodes,graph.wires);
  assert.deepEqual(circuit.issues,[]);
  const signals = {};
  for (const n of circuit.inputs) {
    const [,pin,k] = /^(.*?[AB]|.*Cin)(\d*)$/.exec(n.name);
    signals[n.id] = (words[pin]>>Number(k))&1;
  }
  const values = circuit.evaluate(signals);
  const result = {};
  for (const n of circuit.outputs) {
    const [,pin,k] = /^(.*?S|.*Cout)(\d*)$/.exec(n.name);
    result[pin] = (result[pin]||0) + values[n.id]*2**Number(k);
  }
  return result;
}

test('16-bit bus connects the full sum and carry to the next stage',()=>{
  const config = [{width:16},{width:16,A:1,Cin:1}];
  const graph = bus.build(config);
  assert.deepEqual(bus.recognize(JSON.parse(JSON.stringify(graph))),config);
  assert.deepEqual(simulate(graph,{A:65535,B:2,U2_B:32768}),
    {S:1,Cout:1,U2_S:32770,U2_Cout:0});
  assert.deepEqual(simulate(graph,{A:0xaaa0,B:0x10,U2_B:0x5550}),
    {S:0xaab0,Cout:0,U2_S:0,U2_Cout:1});
});

test('carry can cross widths, data cannot cross widths or form feedback',()=>{
  assert.throws(()=>bus.build([{width:4},{width:8,B:1}]),/位宽/);
  assert.throws(()=>bus.build([{width:4,A:1}]),/前级/);
  const graph = bus.build([{width:4},{width:20,Cin:1}]);
  assert.equal(simulate(graph,{A:15,B:1,U2_A:1048575}).U2_Cout,1);
});

test('rewiring preserves moved gates and switches, rejects partial hand edits',()=>{
  const graph = bus.build([{width:4},{width:4,B:1}]);
  const first = graph.nodes[0];
  graph.signals[first.id] = 1;
  first.x = 850;
  const local = bus.build([{width:4},{width:4}],graph);
  assert.equal(local.nodes[0].x,850);
  assert.equal(local.signals[first.id],1);
  assert.equal(simulate(local,{A:7,U2_B:3}).U2_S,3);
  local.wires[0].from.id = first.id;
  assert.equal(bus.recognize(local),null);
});

test('one chip remains compatible with the stacked physical compiler',()=>{
  const graph = bus.build([{width:16}]);
  const result = physical.compile(layout(compileCircuit(graph.nodes,graph.wires)));
  assert.equal(result.floors.count,16);
});

test('word input accepts unsigned decimal, binary and hexadecimal in range',()=>{
  for (const text of ['255','0xff','0b11111111']) assert.equal(bus.parseWord(text,8),255);
  for (const text of ['','0x100','-1','1e2','1.5','0b2']) assert.throws(()=>bus.parseWord(text,8));
});
