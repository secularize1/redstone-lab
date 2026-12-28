const test = require('node:test');
const assert = require('node:assert/strict');
const {compileCircuit} = require('../simulation.js');
const {layout, pack} = require('../minecraft.js');
const {node, wire, adder} = require('./adder.js');

// Interpret only the commands emitted in update.mcfunction. Keep the previous
// driver blocks across ticks so both transitions and unchanged outputs matter.
function tick(lines, blocks) {
  const scores = new Map();
  function read(key) {
    assert.ok(scores.has(key), 'Score read before its first write: ' + key);
    return scores.get(key);
  }
  for (const line of lines) {
    let m;
    if ((m = /^execute store success score (\S+) if block (.+) minecraft:lever\[powered=true\]$/.exec(line))) {
      scores.set(m[1], Number(blocks.get(m[2]) === 'on'));
    } else if ((m = /^execute store success score (\S+) if score (\S+) matches 0$/.exec(line))) {
      scores.set(m[1], Number(read(m[2]) === 0));
    } else if ((m = /^execute store success score (\S+) unless score (\S+) = (\S+)$/.exec(line))) {
      scores.set(m[1], Number(read(m[2]) !== read(m[3])));
    } else if ((m = /^scoreboard players operation (\S+) (=|\*=|>) (\S+)$/.exec(line))) {
      const [, out, op, source] = m;
      const value = read(source);
      if (op === '=') scores.set(out, value);
      if (op === '*=') scores.set(out, read(out) * value);
      if (op === '>') scores.set(out, Math.max(read(out), value));
    } else if ((m = /^execute if score (\S+) matches ([01]) if block (.+) minecraft:redstone_lamp if block (.+) (\S+) run setblock (.+) (\S+)$/.exec(line))) {
      const [, key, value, lamp, driver, before, at, after] = m;
      assert.equal(at, driver);
      if (read(key) === Number(value) && blocks.get(lamp) === 'minecraft:redstone_lamp' &&
          blocks.get(driver) === before) blocks.set(at, after);
    } else {
      assert.fail('Unexpected update command: ' + line);
    }
  }
}

function panel(circuit, initial) {
  const plan = layout(circuit, initial);
  const files = pack(plan);
  const path = 'data/' + plan.namespace + '/functions/';
  const lines = files[path + 'update.mcfunction'].trim().replaceAll(' ' + plan.namespace, '')
    .split('\n').filter(line => !line.endsWith(' run return 0'));
  const blocks = new Map();
  for (const line of files[path + 'install.mcfunction'].split('\n')) {
    const m = /^setblock (\S+ \S+ \S+) (.+) keep$/.exec(line);
    if (m) blocks.set(m[1], m[2]);
  }
  const x = id => '~' + (plan.pins.find(p => p.id === id).x || '');
  return {lines, blocks, x};
}

function verify(circuit) {
  const {inputs, outputs, evaluate} = circuit;
  const initial = Object.fromEntries(inputs.map(({id}, i) => [id, i % 2]));
  const {lines, blocks, x} = panel(circuit, initial);
  for (const {id} of inputs) {
    assert.equal(blocks.get(x(id) + ' ~1 ~-1'), 'minecraft:lever[face=wall,facing=north,powered=' + Boolean(initial[id]) + ']');
  }
  function check(signals) {
    const expected = evaluate(signals);
    for (const {id} of outputs) {
      assert.equal(blocks.get(x(id) + ' ~1 ~'), 'minecraft:redstone_lamp');
      assert.equal(blocks.get(x(id) + ' ~1 ~1'), expected[id] ? 'minecraft:redstone_block' : 'minecraft:black_stained_glass',
        id + ' for ' + JSON.stringify(signals));
    }
  }
  check(initial);
  for (let row = 0; row < 2 ** inputs.length; row++) {
    const signals = {};
    inputs.forEach(({id}, bit) => {
      signals[id] = (row >> bit) & 1;
      blocks.set(x(id) + ' ~1 ~-1', signals[id] ? 'on' : 'off');
    });
    tick(lines, blocks);
    check(signals);
  }
}

test('exported scoreboard commands match all six gates and a direct wire', () => {
  const nodes = [node('A', 'INPUT'), node('B', 'INPUT'), node('pass', 'OUTPUT')];
  const wires = [wire('A', 'pass')];
  for (const type of ['AND', 'OR', 'NOT', 'XOR', 'NAND', 'NOR']) {
    nodes.push(node(type + '_out', 'OUTPUT'), node(type, type));
    wires.push(wire('A', type), wire(type, type + '_out'));
    if (type !== 'NOT') wires.push(wire('B', type, 'B'));
  }
  verify(compileCircuit(nodes, wires));
});

test('exported four-bit adder updates its five lamp drivers for all 512 inputs', () => {
  const {nodes, wires} = adder();
  verify(compileCircuit(nodes, wires));
});

test('a replaced lamp or driver leaves the output column untouched', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('Y', 'OUTPUT')], [wire('A', 'Y')]);
  for (const initial of [0, 1]) {
    for (const z of ['~', '~1']) {
      const {lines, blocks, x} = panel(circuit, {A: initial});
      blocks.set(x('A') + ' ~1 ~-1', initial ? 'off' : 'on');
      blocks.set(x('Y') + ' ~1 ' + z, 'minecraft:chest');
      const before = new Map(blocks);
      tick(lines, blocks);
      assert.deepEqual(blocks, before);
    }
  }
});

test('automatic placement runs once in a new save and is absent from existing-world packs', () => {
  const {nodes, wires} = adder();
  const plan = layout(compileCircuit(nodes, wires));
  const path = 'data/' + plan.namespace + '/functions/';
  const existing = pack(plan);
  assert.equal(existing[path + 'init.mcfunction'], undefined);
  assert.equal(existing['data/minecraft/tags/functions/load.json'], undefined);
  assert.doesNotMatch(existing[path + 'tick.mcfunction'], /:(init|build|place|install)\b/);
  const fresh = pack(plan, true);
  assert.match(fresh[path + 'tick.mcfunction'], /unless data storage \S+:state started .*if loaded .*:init\b/);
  assert.match(fresh[path + 'init.mcfunction'], /:state started set value 1b/);
});

test('every placed block has a clearance and undo check, and undo only removes placed blocks', () => {
  const {nodes, wires} = adder();
  const plan = layout(compileCircuit(nodes, wires));
  const files = pack(plan);
  const command = name => files['data/' + plan.namespace + '/functions/' + name + '.mcfunction'];
  const positions = (name, pattern) => new Set([...command(name).matchAll(pattern)].map(m => m[1]));
  const installed = positions('install', /setblock (~\S* ~\S* ~\S*) .+ keep$/gm);
  assert.equal(installed.size, (2 * plan.radius + 1) * 3 + plan.pins.length * 2);
  const air = positions('build', /if block (~\S* ~\S* ~\S*) minecraft:air\b/g);
  assert.equal(air.size, (2 * plan.radius + 1) * 9);
  for (const at of installed) assert.ok(air.has(at), 'Missing placement check at ' + at);
  assert.deepEqual(positions('check', /if block (~\S* ~\S* ~\S*) /g), installed);
  assert.deepEqual(positions('check', /setblock (~\S* ~\S* ~\S*) minecraft:air\b/g), installed);
  assert.equal(command('remove'), undefined);
  for (const name of ['install', 'update', 'check']) {
    assert.match(command(name), /unless entity @s\[type=minecraft:marker,tag=rsl_\w+,distance=\.\.0\.01\] run return 0/);
  }
  assert.ok(command('check').includes('intact byte 1 if score #count ' + plan.namespace + ' matches ' + installed.size));
  assert.match(command('check'), /\{intact:1b\} run return 0\ndata remove .+\nsetblock/);
  assert.match(command('build'), /run scoreboard objectives remove .+\nexecute unless data storage .+ \{clear:1b\} run return 0/);
});

test('preview shows powered pins, never writes blocks, and expires only its own displays', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('Y', 'OUTPUT')], [wire('A', 'Y')]);
  const plan = layout(circuit, {A: 1});
  const files = pack(plan);
  const command = name => files['data/' + plan.namespace + '/functions/' + name + '.mcfunction'];
  const outline = command('outline');
  assert.doesNotMatch(outline, /\b(setblock|fill|clone)\b|:(build|install)\b/);
  assert.match(outline, /"minecraft:lever".*"powered":"true"/);
  assert.match(outline, /"minecraft:redstone_lamp".*"lit":"true"/);
  const tag = plan.namespace + '_preview';
  assert.ok(outline.includes('scoreboard players set #ttl ' + plan.namespace + ' 200'));
  assert.match(outline, /summon minecraft:block_display ~0\.5 ~1 ~-1\.5 .*minecraft:lever.*"face":"wall","facing":"north"/);
  assert.match(outline, /summon minecraft:text_display ~1 ~2\.37 ~-0\.6 .*"text":"A"/);
  const models = outline.split('\n').filter(line => line.startsWith('summon '));
  assert.equal(models.length, (2 * plan.radius + 1) * 3 + 2 * plan.pins.length);
  for (const model of models) assert.ok(model.includes('Tags:["' + tag + '"]'));
  assert.match(command('tick'), /unless score #ttl \S+ matches 1\.\. run function \S+:expire/);
  for (const type of ['block_display', 'text_display']) {
    const cleanup = 'kill @e[type=minecraft:' + type + ',tag=' + tag + ']';
    assert.ok(command('expire').includes(cleanup));
    assert.ok(command('tick').includes(cleanup), 'Remove expired previews when a chunk reloads');
  }
});

test('labels stay on one command line and input changes isolate pack state', () => {
  const input = {...node('a', 'INPUT'), name: "A'\\\n§\u2028灯💡0123456789"};
  const circuit = compileCircuit([input, node('Y', 'OUTPUT')], [wire('a', 'Y')]);
  const plan = layout(circuit, {a: 1});
  assert.equal(plan.pins[0].label, "A'\\   灯💡01");
  assert.equal(plan.namespace, layout(circuit, {a: 1}).namespace);
  assert.notEqual(plan.namespace, layout(circuit, {a: 0}).namespace);
  assert.match(plan.namespace, /^rsl_[a-f0-9]{8}$/);
  const files = pack(plan);
  for (const name of ['install', 'outline', 'check']) {
    const content = files['data/' + plan.namespace + '/functions/' + name + '.mcfunction'];
    assert.doesNotMatch(content, /[§\r\u2028]/);
    assert.equal(content.split('\n').filter(line => line.includes("A\\'") && line.includes('灯💡01')).length, 1);
  }
});

test('export rejects missing wires, cycles and circuits beyond either size limit', () => {
  const io = [node('A', 'INPUT'), node('Y', 'OUTPUT')];
  assert.throws(() => layout(compileCircuit(io, [])), /未连接/);
  assert.throws(() => layout(compileCircuit([...io, node('g', 'NOT')],
    [wire('g', 'g'), wire('g', 'Y')])), /环路/);
  const nodes = [node('A', 'INPUT')], wires = [];
  for (let i = 0; i < 480; i++) {
    wires.push(wire(nodes.at(-1).id, 'g' + i));
    nodes.push(node('g' + i, 'NOT'));
  }
  for (let i = 0; i < 31; i++) {
    nodes.push(node('Y' + i, 'OUTPUT'));
    wires.push(wire('g479', 'Y' + i));
  }
  const plan = layout(compileCircuit(nodes, wires));
  assert.equal(plan.pins.length, 32);
  assert.equal(plan.steps.length, 512);
  assert.throws(() => layout(compileCircuit([...nodes, node('extra', 'NOT')],
    [...wires, wire('A', 'extra')])), /512/);
  const many = Array.from({length: 64}, (_, i) => node('in' + i, 'INPUT'));
  assert.throws(() => layout(compileCircuit([...many, io[1]], [wire('in0', 'Y')])), /64/);
});

test('physical export contains real redstone blocks and no scoreboard simulator', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('N', 'NOT'), node('Y', 'OUTPUT')],
    [wire('A', 'N'), wire('N', 'Y')]);
  const plan = layout(circuit, {A: 0});
  const files = pack(plan, false, {mode: 'physical'});
  const path = 'data/' + plan.namespace + '/functions/';
  const install = files[path + 'install.mcfunction'];
  assert.match(install, /minecraft:lever\[/);
  assert.match(install, /minecraft:redstone_torch/);
  assert.match(install, /minecraft:redstone_lamp/);
  const manifest = JSON.parse(files['redstone-physical-manifest.json']);
  const wireBlock = manifest.blocks.find(b => b.id === 'minecraft:redstone_wire');
  assert.ok(wireBlock);
  assert.ok(Object.values(wireBlock.properties).includes('side'));
  assert.doesNotMatch(JSON.stringify(files), /scoreboard/);
  assert.equal(files['data/minecraft/tags/functions/tick.json'], undefined);
});

test('physical export checks clear space before placement and protects modified blocks on undo', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('N', 'NOT'), node('Y', 'OUTPUT')],
    [wire('A', 'N'), wire('N', 'Y')]);
  const plan = layout(circuit, {A: 0});
  const files = pack(plan, false, {mode: 'physical'});
  const path = 'data/' + plan.namespace + '/functions/';
  const build = files[path + 'build.mcfunction'];
  const undo = files[path + 'undo.mcfunction'];
  assert.match(build, /unless block ~ ~1 ~ minecraft:air run data remove storage/);
  assert.match(build, /目标区域存在方块/);
  assert.match(undo, /unless block ~ ~1 ~ minecraft:smooth_stone run data remove storage/);
  assert.match(undo, /检测到物理红石结构被改动/);
});

test('physical pack includes an auditable block manifest', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('N', 'NOT'), node('Y', 'OUTPUT')],
    [wire('A', 'N'), wire('N', 'Y')]);
  const plan = layout(circuit, {A: 0});
  const files = pack(plan, false, {mode: 'physical'});
  const manifest = JSON.parse(files['redstone-physical-manifest.json']);
  assert.equal(manifest.format, 'redstone-lab.physical.v1');
  assert.equal(manifest.mode, 'physical-linear-v1');
  assert.ok(manifest.blocks.some(b => b.id === 'minecraft:redstone_torch'));
  assert.equal(manifest.blocks.length, files['data/' + plan.namespace + '/functions/install.mcfunction'].split('\n').filter(x => x.startsWith('setblock ')).length);
});

test('physical world packs place the structure above the flat-world surface', () => {
  const circuit = compileCircuit([node('A', 'INPUT'), node('N', 'NOT'), node('Y', 'OUTPUT')],
    [wire('A', 'N'), wire('N', 'Y')]);
  const plan = layout(circuit, {A: 0});
  const files = pack(plan, true, {mode: 'physical'});
  const manifest = JSON.parse(files['redstone-physical-manifest.json']);
  assert.equal(Math.min(...manifest.blocks.map(b => b.y)), 1);
  assert.deepEqual(JSON.parse(files['data/minecraft/tags/functions/tick.json']), {values: [plan.namespace + ':tick']});
  assert.doesNotMatch(files['data/' + plan.namespace + '/functions/tick.mcfunction'], /scoreboard|return /);
});

test('compact rows evaluate both 16-bit chips and protect every occupied cell', () => {
  const bus = require('../adder-bus.js');
  const chips = [{width:16},{width:16,A:1,Cin:1}];
  const graph = bus.build(chips);
  const circuit = compileCircuit(graph.nodes,graph.wires);
  const plan = layout(circuit,{},'panel',chips);
  assert.equal(plan.pins.length,83);
  assert.deepEqual([2*plan.radius+1,plan.depth],[35,27]);
  assert.deepEqual(plan.rows.map(r=>r.title),['U1 · A','U1 · B','U1 · S','U2 · B','U2 · S']);
  const files = pack(plan,true);
  const get = name => files['data/'+plan.namespace+'/functions/'+name+'.mcfunction'];
  const lines = get('update').trim().replaceAll(' '+plan.namespace,'').split('\n')
    .filter(line=>!line.endsWith(' run return 0'));
  const blocks = new Map();
  const air = new Set([...get('build').matchAll(/if block (~\S* ~\S* ~\S*) minecraft:air/g)].map(m=>m[1]));
  const undo = new Set([...get('check').matchAll(/setblock (~\S* ~\S* ~\S*) minecraft:air/g)].map(m=>m[1]));
  for (const [,at,block] of get('install').matchAll(/^setblock (~\S* ~\S* ~\S*) (.+) keep$/gm)) {
    assert.ok(!blocks.has(at) && air.has(at) && undo.has(at),at);
    blocks.set(at,block);
  }
  assert.equal(blocks.size,undo.size);
  const pos = (p,dz) => [p.x,1,p.z+dz].map(v=>'~'+(v||'')).join(' ');
  for (const seed of [0,1,65535,0xabc0,0x3210,0]) {
    const signals = {};
    for (const pin of plan.pins.filter(p=>p.type==='INPUT')) {
      const [,word,bit] = /^(Cin|A|B|U2_B)(\d*)$/.exec(pin.label);
      signals[pin.id] = ({Cin:seed,A:seed,B:seed*7,U2_B:seed*13}[word]>>Number(bit))&1;
      blocks.set(pos(pin,-1),signals[pin.id]?'on':'off');
    }
    tick(lines,blocks);
    const expected = circuit.evaluate(signals);
    for (const pin of plan.pins.filter(p=>p.type==='OUTPUT'))
      assert.equal(blocks.get(pos(pin,1)), expected[pin.id]?'minecraft:redstone_block':'minecraft:black_stained_glass',pin.label);
  }
});

test('panel layout folds more than ten rows without overlapping pins',()=>{
  const bus = require('../adder-bus.js');
  const chips = Array.from({length:6},()=>({width:8}));
  const graph = bus.build(chips);
  const plan = layout(compileCircuit(graph.nodes,graph.wires),{},'panel',chips);
  assert.equal(new Set(plan.pins.map(p=>[p.x,p.z].join())).size,plan.pins.length);
  const files = pack(plan);
  const install = files['data/'+plan.namespace+'/functions/install.mcfunction'];
  const positions = [...install.matchAll(/^setblock (~\S* ~\S* ~\S*) /gm)].map(m=>m[1]);
  assert.equal(positions.length,new Set(positions).size);
});
