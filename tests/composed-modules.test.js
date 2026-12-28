const test = require('node:test');
const assert = require('node:assert/strict');
const {compile, validateStructure, validateElectricalContinuity} = require('../redstone-physical.js');
const {layout, pack} = require('../minecraft.js');
const {world} = require('../minecraft-archive.js');
const {compileCircuit} = require('../simulation.js');
const {node, wire} = require('./adder.js');
const port = (id, name, to, input='A') => ({from:{id, name, kind:'out'},to:{id:to,name:input,kind:'in'}});

// Independent static wiring evaluator for the new NOR layout; it reads block
// coordinates and repeater directions, never the logical chain or lamp states.
// It is not a Minecraft tick simulator, but catches merged buses, missing
// connections, reversed repeaters and incorrect gate/port lowering.
function wiringEvaluator(blocks) {
  const key = (x,y,z) => [x,y,z].join(',');
  const map = new Map(blocks.map(b=>[key(b.x,b.y,b.z),b]));
  const get = (x,y,z)=>map.get(key(x,y,z));
  const dust = b=>b?.id === 'minecraft:redstone_wire';
  const group = new Map(), nets=[];
  const directions = [[1,0],[-1,0],[0,1],[0,-1]];
  for (const b of blocks.filter(dust)) {
    if (group.has(b)) continue;
    const net = {cells:[],drivers:[]};
    nets.push(net); group.set(b,net);
    const queue=[b];
    for (const c of queue) {
      net.cells.push(c);
      for (const [dx,dz] of directions) {
        const at = get(c.x+dx,c.y,c.z+dz);
        const next = dust(at) ? at : at && !get(c.x,c.y+1,c.z) ? get(c.x+dx,c.y+1,c.z+dz) : !at ? get(c.x+dx,c.y-1,c.z+dz) : null;
        if (dust(next) && !group.has(next)) {group.set(next,net);queue.push(next);}
      }
    }
  }
  const rep = blocks.filter(b=>b.id==='minecraft:repeater');
  const axes={north:[0,-1],south:[0,1],west:[-1,0],east:[1,0]};
  const inputs = blocks.filter(b=>b.id==='minecraft:lever');
  const feeds = new Map();
  const attach=(b,driver)=>{assert.ok(group.has(b)); group.get(b).drivers.push(driver);};
  for (const lever of inputs) attach(get(lever.x,lever.y+1,lever.z+1),{type:'lever',lever});
  for (const r of rep) {
    const [dx,dz]=axes[r.properties.facing];
    const inNet=group.get(get(r.x+dx,r.y,r.z+dz));
    assert.ok(inNet,'repeater input must be dust');
    const out=get(r.x-dx,r.y,r.z-dz);
    const driver={type:'repeater',net:inNet};
    if (dust(out)) attach(out,driver);
    else {assert.ok(out);feeds.set(out,inNet);}
  }
  for (const torch of blocks.filter(b=>b.id==='minecraft:redstone_wall_torch')) {
    assert.equal(torch.properties.facing,'east');
    const gate=get(torch.x-1,torch.y,torch.z);
    assert.ok(feeds.has(gate),'wall torch must be driven via gate block');
    attach(get(torch.x+1,torch.y,torch.z),{type:'torch',net:feeds.get(gate)});
  }
  return (signals,outputs) => {
    const memo=new Map(), active=new Set();
    const evaluate=net=>{
      assert.ok(net,'missing net');
      if(memo.has(net))return memo.get(net);
      assert.ok(!active.has(net),'unexpected physical feedback loop');
      active.add(net);
      assert.ok(net.drivers.length,'floating dust bus');
      const values=net.drivers.map(d=>d.type==='lever'?!!signals.get(d.lever):d.type==='torch'?!evaluate(d.net):evaluate(d.net));
      const result=values.some(Boolean); active.delete(net);memo.set(net,result);
      return result;
    };
    return Object.fromEntries(outputs.map(o=>[o.id,Number(evaluate(feeds.get(get(o.x,o.y,o.z))))]));
  };
}
function fixture(types,wires) {
  const circuit=compileCircuit(types.map(([id,type])=>node(id,type)),wires);
  assert.deepEqual(circuit.issues,[]);
  return circuit;
}
function check(circuit) {
  const first=layout(circuit,{});
  const result=compile(first);
  assert.equal(result.mode,'physical-composite-v1');
  assert.ok(validateStructure(result.blocks));
  assert.ok(validateElectricalContinuity(result.blocks));
  assert.equal(result.blocks.filter(b=>b.id==='minecraft:lever').length,circuit.inputs.length);
  assert.equal(result.outputs.length,circuit.outputs.length);
  assert.equal(result.blocks.filter(b=>b.id==='minecraft:redstone_lamp').length,circuit.outputs.length);
  const controls=result.blocks.filter(b=>b.id==='minecraft:lever');
  const inputSteps=first.steps.filter(s=>s.type==='INPUT');
  const evaluate=wiringEvaluator(result.blocks);
  for(let bits=0;bits<2**inputSteps.length;bits++){
    const signals=Object.fromEntries(inputSteps.map((s,i)=>[s.id,(bits>>i)&1]));
    const values=circuit.evaluate(signals);
    const expected=Object.fromEntries(circuit.outputs.map(o=>[o.id,values[o.id]]));
    assert.deepEqual(evaluate(new Map(controls.map((lever,i)=>[lever,signals[inputSteps[i].id]])),result.outputs),expected);
    const next=compile(layout(circuit,signals));
    for(const o of next.outputs){
      const lamp=next.blocks.find(b=>b.x===o.x&&b.y===o.y&&b.z===o.z);
      assert.equal(lamp.properties.lit,String(Boolean(expected[o.id])));
    }
  }
  return first;
}
const muxNot=()=>fixture([['A','INPUT'],['B','INPUT'],['S','INPUT'],['M','MUX2'],['N','NOT'],['Y','OUTPUT']],
  [wire('A','M'),wire('B','M','B'),wire('S','M','S'),wire('M','N'),wire('N','Y')]);

test('MUX2 followed by NOT exports a real connected circuit for all 8 input states', async()=>{
  const plan=check(muxNot());
  const files=pack(plan,true,{mode:'physical'});
  const manifest=JSON.parse(files['redstone-physical-manifest.json']);
  assert.equal(manifest.mode,'physical-composite-v1');
  assert.ok(manifest.blocks.some(b=>b.id==='minecraft:redstone_wall_torch'));
  assert.ok(manifest.blocks.some(b=>b.id==='minecraft:redstone_wire'&&Object.values(b.properties).includes('up')));
  assert.doesNotMatch(JSON.stringify(files),/scoreboard/);
  assert.match(files['data/'+plan.namespace+'/functions/tick.mcfunction'],/minecraft:cyan_concrete/);
  const bytes=await world(files,{folder:'mux_not_test',name:'MUX test',spawnX:0,spawnZ:0});
  assert.ok(bytes.length>10000);
  assert.ok(Buffer.from(bytes).includes(Buffer.from('mux_not_test/region/')));
});

test('decoder Y3 can be inverted while Y0, Y1 and Y2 stay distinct',()=>{
  check(fixture([['A','INPUT'],['B','INPUT'],['D','DECODER2'],['N','NOT'],...Array.from({length:4},(_,i)=>['Y'+i,'OUTPUT'])],
    [wire('A','D'),wire('B','D','B'),...Array.from({length:3},(_,i)=>port('D','Y'+i,'Y'+i)),port('D','Y3','N'),wire('N','Y3')]));
});

test('decoder output ports compose into MUX2 without duplicating input levers',()=>{
  check(fixture([['A','INPUT'],['B','INPUT'],['S','INPUT'],['D','DECODER2'],['M','MUX2'],['Y','OUTPUT']],
    [wire('A','D'),wire('B','D','B'),port('D','Y0','M'),port('D','Y3','M','B'),wire('S','M','S'),wire('M','Y')]));
});

test('a partial decoder can use Y2 without connecting its other ports',()=>{
  check(fixture([['A','INPUT'],['B','INPUT'],['D','DECODER2'],['Y','OUTPUT']],
    [wire('A','D'),wire('B','D','B'),port('D','Y2','Y')]));
});

test('multiple MUX2 nodes and a primitive XNOR compose without ID collisions',()=>{
  check(fixture([['__physical_0','INPUT'],['B','INPUT'],['S','INPUT'],['M1','MUX2'],['M2','MUX2'],['X','XNOR'],['Y','OUTPUT']],
    [wire('__physical_0','M1'),wire('B','M1','B'),wire('S','M1','S'),wire('M1','M2'),wire('__physical_0','M2','B'),wire('S','M2','S'),wire('M1','X'),wire('M2','X','B'),wire('X','Y')]));
});
