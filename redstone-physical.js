// Physical redstone compiler. This module emits real Minecraft blocks.
// The compiler emits real block manifests and fails closed on unsupported topologies.
// Supported layouts include primitive gates, adders, and serial multi-level gate chains.
const PhysicalRedstone = (() => {
  const block = (x, y, z, id, properties = {}) => ({x, y, z, id: 'minecraft:' + id, properties});
  const key = b => `${b.x},${b.y},${b.z}`;

  function validateBlocks(blocks) {
    const seen = new Set();
    for (const b of blocks) {
      if (!Number.isInteger(b.x) || !Number.isInteger(b.y) || !Number.isInteger(b.z))
        throw Error('物理红石布局包含非整数坐标');
      if (seen.has(key(b))) throw Error('物理红石布局存在方块重叠：' + key(b));
      seen.add(key(b));
    }
    return true;
  }

  function validateStructure(blocks) {
    validateBlocks(blocks);
    const map = new Map(blocks.map(b => [key(b), b]));
    const has = (x, y, z) => map.has(`${x},${y},${z}`);
    for (const b of blocks) {
      if (b.id === 'minecraft:redstone_wire' && !has(b.x, b.y - 1, b.z))
        throw Error('红石线缺少支撑方块：' + key(b));
      if (b.id === 'minecraft:redstone_lamp' && !has(b.x, b.y - 1, b.z))
        throw Error('红石灯缺少支撑方块：' + key(b));
      if (b.id === 'minecraft:redstone_wall_torch') {
        const d = {north:[0,1],south:[0,-1],east:[-1,0],west:[1,0]}[b.properties?.facing];
        if (!d || !has(b.x+d[0],b.y,b.z+d[1])) throw Error('红石墙火把缺少附着方块：' + key(b));
      }
      if (b.id === 'minecraft:redstone_torch') {
        const supported = b.y > 0 ? has(b.x, b.y - 1, b.z) : has(b.x - 1, b.y, b.z) || has(b.x + 1, b.y, b.z);
        if (!supported) throw Error('红石火把缺少支撑方块：' + key(b));
      }
      if (b.id === 'minecraft:lever' && b.properties?.face === 'wall') {
        const support = b.properties.facing === 'north' ? [b.x, b.y, b.z + 1] :
          b.properties.facing === 'south' ? [b.x, b.y, b.z - 1] :
          b.properties.facing === 'east' ? [b.x - 1, b.y, b.z] : [b.x + 1, b.y, b.z];
        if (!has(...support)) throw Error('拉杆缺少附着方块：' + key(b));
      }
    }
    return true;
  }

  function notGate(x, y, z) {
    // The torch is mounted on the east face of the base block. Dust enters
    // from west and leaves east. Support blocks keep every dust cell grounded.
    return [
      block(x, y, z, 'smooth_stone'),
      block(x - 1, y, z, 'smooth_stone'),
      block(x + 1, y, z, 'smooth_stone'),
      block(x - 1, y + 1, z, 'redstone_wire'),
      block(x + 1, y + 1, z, 'redstone_wire'),
      block(x, y + 1, z, 'redstone_torch'),
    ];
  }


  function addUnique(blocks, item) {
    if (!blocks.some(b => b.x === item.x && b.y === item.y && b.z === item.z)) blocks.push(item);
  }
  function wire(blocks, x, z) {
    addUnique(blocks, block(x, 0, z, 'smooth_stone'));
    addUnique(blocks, block(x, 1, z, 'redstone_wire'));
  }

  function repeater(blocks, x, z, facing) {
    addUnique(blocks, block(x, 0, z, 'smooth_stone'));
    addUnique(blocks, block(x, 1, z, 'repeater', {facing, delay: '1', locked: 'false', powered: 'false'}));
  }
  // Route an axis-aligned signal and refresh it before redstone dust reaches
  // its 15-block strength limit. The final cell remains dust so it can feed a
  // gate input port or branch again.
  function signalPath(blocks, x1, z1, x2, z2) {
    const walk = (a, b, fixed, horizontal) => {
      const step = a <= b ? 1 : -1, length = Math.abs(b - a);
      for (let i = 0; i <= length; i++) {
        const value = a + i * step, x = horizontal ? value : fixed, z = horizontal ? fixed : value;
        const atEnd = i === length;
        const refresh = i > 0 && !atEnd && i % 14 === 0;
        if (refresh) repeater(blocks, x, z, horizontal ? (step > 0 ? 'east' : 'west') : (step > 0 ? 'south' : 'north'));
        else wire(blocks, x, z);
      }
    };
    if (x1 !== x2) walk(x1, x2, z1, true);
    if (z1 !== z2) walk(z1, z2, x2, false);
  }
  function twoInputGate(plan, type) {
    const {steps, pins} = plan;
    const inputs = steps.filter(s => s.type === 'INPUT');
    const gate = steps.find(s => s.type === type);
    const output = steps.find(s => s.type === 'OUTPUT');
    if (inputs.length !== 2 || !gate || !output || steps.length !== 4 ||
        !gate.sources || gate.sources.length !== 2 || !gate.sources.every(id => inputs.some(i => i.id === id)) ||
        !output.sources || output.sources.length !== 1 || output.sources[0] !== gate.id)
      return null;
    const blocks = [], pin = id => pins.find(p => p.id === id);
    // Two levers approach a shared dust cell on top of the NOR base.
    for (const [i, input] of inputs.entries()) {
      const z = i ? 2 : -2;
      addUnique(blocks, block(0, 0, z, 'smooth_stone'));
      addUnique(blocks, block(0, 0, z - (i ? -1 : 1), 'lever', {face: 'wall', facing: i ? 'south' : 'north', powered: String(Boolean(pin(input.id)?.value))}));
      wire(blocks, 0, z);
      for (let x = 1; x <= 4; x++) wire(blocks, x, z);
      for (let zz = z; zz !== 0; zz += z > 0 ? -1 : 1) wire(blocks, 4, zz);
    }
    addUnique(blocks, block(4, 0, 0, 'smooth_stone'));
    addUnique(blocks, block(4, 1, 0, 'redstone_wire'));
    addUnique(blocks, block(5, 0, 0, 'redstone_torch', {facing: 'east'}));
    if (type === 'OR') {
      // NOR followed by a physical inverter.
      blocks.push(...notGate(8, 0, 0));
      for (let x = 6; x <= 7; x++) wire(blocks, x, 0);
      wire(blocks, 9, 0);
      addUnique(blocks, block(12, 0, 0, 'smooth_stone'));
      const p = pin(output.id);
      addUnique(blocks, block(12, 1, 0, 'redstone_lamp', {lit: String(Boolean(p?.value))}));
      for (let x = 10; x <= 11; x++) wire(blocks, x, 0);
    } else {
      for (let x = 6; x <= 7; x++) wire(blocks, x, 0);
      addUnique(blocks, block(8, 0, 0, 'smooth_stone'));
      const p = pin(output.id);
      addUnique(blocks, block(8, 1, 0, 'redstone_lamp', {lit: String(Boolean(p?.value))}));
    }
    validateStructure(blocks);
    return {mode: 'physical-two-input-v1', blocks, chain: inputs.map(s => ({id: s.id, type: s.type})).concat([{id: gate.id, type}, {id: output.id, type: 'OUTPUT'}])};
  }


  function twoInputDeMorgan(plan, type) {
    const {steps, pins} = plan;
    const inputs = steps.filter(s => s.type === 'INPUT');
    const gate = steps.find(s => s.type === type);
    const output = steps.find(s => s.type === 'OUTPUT');
    if (inputs.length !== 2 || !gate || !output || steps.length !== 4 ||
        !gate.sources || gate.sources.length !== 2 || !gate.sources.every(id => inputs.some(i => i.id === id)) ||
        !output.sources || output.sources.length !== 1 || output.sources[0] !== gate.id) return null;
    const blocks = [], pin = id => pins.find(p => p.id === id);
    for (const [i, input] of inputs.entries()) {
      const z = i ? 3 : -3;
      addUnique(blocks, block(0, 0, z, 'smooth_stone'));
      addUnique(blocks, block(0, 0, z + (i ? 1 : -1), 'lever', {face: 'wall', facing: i ? 'south' : 'north', powered: String(Boolean(pin(input.id)?.value))}));
      blocks.push(...notGate(3, 0, z));
      wire(blocks, 0, z);
      for (let x = 1; x <= 2; x++) wire(blocks, x, z);
      for (let x = 4; x <= 6; x++) wire(blocks, x, z);
    }
    // Join the two inverted inputs and feed a NOR. De Morgan gives AND.
    for (let z = -3; z <= 3; z++) wire(blocks, 6, z);
    addUnique(blocks, block(7, 0, 0, 'smooth_stone'));
    addUnique(blocks, block(7, 1, 0, 'redstone_wire'));
    addUnique(blocks, block(8, 0, 0, 'redstone_torch', {facing: 'east'}));
    if (type === 'NAND') {
      blocks.push(...notGate(11, 0, 0));
      for (let x = 9; x <= 10; x++) wire(blocks, x, 0);
      const p = pin(output.id);
      for (let x = 12; x <= 14; x++) wire(blocks, x, 0);
      addUnique(blocks, block(15, 0, 0, 'smooth_stone'));
      addUnique(blocks, block(15, 1, 0, 'redstone_lamp', {lit: String(Boolean(p?.value))}));
    } else {
      for (let x = 9; x <= 10; x++) wire(blocks, x, 0);
      const p = pin(output.id);
      addUnique(blocks, block(11, 0, 0, 'smooth_stone'));
      addUnique(blocks, block(11, 1, 0, 'redstone_lamp', {lit: String(Boolean(p?.value))}));
    }
    validateStructure(blocks);
    return {mode: 'physical-demorgan-v1', blocks, chain: inputs.map(s => ({id: s.id, type: s.type})).concat([{id: gate.id, type}, {id: output.id, type: 'OUTPUT'}])};
  }


  function xorFourNor(plan) {
    const {steps, pins} = plan;
    const inputs = steps.filter(s => s.type === 'INPUT');
    const gate = steps.find(s => s.type === 'XOR');
    const output = steps.find(s => s.type === 'OUTPUT');
    if (inputs.length !== 2 || !gate || !output || steps.length !== 4 || !gate.sources || gate.sources.length !== 2 ||
        !gate.sources.every(id => inputs.some(i => i.id === id)) || !output.sources || output.sources[0] !== gate.id) return null;
    const blocks = [], pin = id => pins.find(p => p.id === id);
    const norAt = (x, z) => {
      addUnique(blocks, block(x, 0, z, 'smooth_stone'));
      addUnique(blocks, block(x, 1, z, 'redstone_wire'));
      addUnique(blocks, block(x + 1, 0, z, 'redstone_torch', {facing: 'east'}));
      wire(blocks, x + 2, z);
    };
    for (const [i, input] of inputs.entries()) {
      const z = i ? 4 : -4;
      addUnique(blocks, block(0, 0, z, 'smooth_stone'));
      addUnique(blocks, block(0, 0, z + (i ? 1 : -1), 'lever', {face: 'wall', facing: i ? 'south' : 'north', powered: String(Boolean(pin(input.id)?.value))}));
      wire(blocks, 0, z);
      for (let x = 1; x <= 7; x++) wire(blocks, x, z);
    }
    norAt(4, 0); norAt(8, -4); norAt(8, 4); norAt(12, 0);
    for (let z = -4; z <= 4; z++) wire(blocks, 3, z);
    for (let z = -4; z <= 4; z++) wire(blocks, 7, z);
    for (let z = -4; z <= 0; z++) wire(blocks, 11, z);
    for (let z = 0; z <= 4; z++) wire(blocks, 11, z);
    const p = pin(output.id);
    for (let x = 14; x <= 15; x++) wire(blocks, x, 0);
    addUnique(blocks, block(16, 0, 0, 'smooth_stone'));
    addUnique(blocks, block(16, 1, 0, 'redstone_lamp', {lit: String(Boolean(p?.value))}));
    validateStructure(blocks);
    return {mode: 'physical-xor-nor-v1', blocks, chain: inputs.map(s => ({id: s.id, type: s.type})).concat([{id: gate.id, type: 'XOR'}, {id: output.id, type: 'OUTPUT'}])};
  }


  function asXorPlan(plan) {
    return {...plan, steps: plan.steps.map(step => step.type === 'XNOR' ? {...step, type: 'XOR'} : step)};
  }

  function appendPostInverter(result, anchor, value = false) {
    const blocks = result.blocks.filter(b => !((b.x === anchor && b.y === 1 && b.z === 0 && b.id === 'minecraft:redstone_lamp') || (b.z === 0 && ((b.y === 0 && (b.x === anchor || b.x === anchor - 1)) || (b.y === 1 && b.x === anchor - 1)))));
    blocks.push(...notGate(anchor, 0, 0));
    for (let x = anchor + 2; x <= anchor + 3; x++) wire(blocks, x, 0);
    addUnique(blocks, block(anchor + 4, 0, 0, 'smooth_stone'));
    addUnique(blocks, block(anchor + 4, 1, 0, 'redstone_lamp', {lit: String(Boolean(value))}));
    validateStructure(blocks);
    return {...result, mode: result.mode.replace('-v1', '-postnot-v1'), blocks};
  }


  function halfAdder(plan) {
    const {steps, pins} = plan;
    const inputs = steps.filter(s => s.type === 'INPUT');
    const xor = steps.find(s => s.type === 'XOR');
    const and = steps.find(s => s.type === 'AND');
    const outputs = steps.filter(s => s.type === 'OUTPUT');
    if (inputs.length !== 2 || !xor || !and || outputs.length !== 2 || steps.length !== 6) return null;
    const outputFor = gate => outputs.find(o => o.sources?.[0] === gate.id);
    const sum = outputFor(xor), carry = outputFor(and);
    if (!sum || !carry || xor.sources?.length !== 2 || and.sources?.length !== 2 ||
        !xor.sources.every(id => inputs.some(i => i.id === id)) || !and.sources.every(id => inputs.some(i => i.id === id))) return null;
    const sub = gate => { const out = outputFor(gate); return {...plan, pins: [...pins.filter(p => p.type === 'INPUT'), pins.find(p => p.id === out.id)], steps: [
      ...inputs.map(i => ({...i})), {...gate, sources: [...gate.sources]}, {...out, sources: [gate.id]}
    ]}; };
    const xorLayout = xorFourNor(sub(xor));
    const andLayout = twoInputDeMorgan(sub(and), "AND");
    if (!xorLayout || !andLayout) return null;
    const blocks = [...xorLayout.blocks];
    for (const b of andLayout.blocks) {
      const z = b.z === -3 ? -10 : b.z === 3 ? 10 : b.z;
      if (b.id === 'minecraft:lever') continue;
      addUnique(blocks, {...b, x: b.x + 20, z});
    }
    // Branch the shared input buses into an isolated AND region. The two
    // vertical branches stay on their own sides, so A and B never cross.
    for (let z = -4; z >= -10; z--) wire(blocks, 1, z);
    for (let z = 4; z <= 10; z++) wire(blocks, 1, z);
    signalPath(blocks, 2, -10, 21, -10);
    signalPath(blocks, 2, 10, 21, 10);
    validateStructure(blocks);
    return {mode: 'physical-half-adder-v1', blocks, chain: inputs.map(s => ({id: s.id, type: s.type})).concat([{id: xor.id, type: 'XOR'}, {id: and.id, type: 'AND'}, {id: sum.id, type: 'OUTPUT'}, {id: carry.id, type: 'OUTPUT'}])};
  }


  function fullAdder(plan) {
    const {steps, pins} = plan;
    const inputs = steps.filter(s => s.type === 'INPUT');
    const outputs = steps.filter(s => s.type === 'OUTPUT');
    const gates = steps.filter(s => ['XOR', 'AND', 'OR'].includes(s.type));
    if (inputs.length !== 3 || outputs.length !== 2 || gates.length !== 5 || steps.length !== 10) return null;
    const inputIds = new Set(inputs.map(s => s.id));
    const xorGates = gates.filter(s => s.type === 'XOR');
    const andGates = gates.filter(s => s.type === 'AND');
    const or = gates.find(s => s.type === 'OR');
    if (xorGates.length !== 2 || andGates.length !== 2 || !or) return null;
    const pair = (a, b) => new Set([a, b]);
    const same = (xs, ys) => xs.length === ys.length && xs.every(x => ys.includes(x));
    const firstXor = xorGates.find(g => g.sources?.length === 2 && g.sources.every(x => inputIds.has(x)));
    const firstAnd = andGates.find(g => g.sources?.length === 2 && g.sources.every(x => inputIds.has(x)));
    if (!firstXor || !firstAnd) return null;
    const carryIn = inputs.find(i => !firstXor.sources.includes(i.id));
    const secondXor = xorGates.find(g => g !== firstXor && same(g.sources, [firstXor.id, carryIn?.id]));
    const secondAnd = andGates.find(g => g !== firstAnd && same(g.sources, [firstXor.id, carryIn?.id]));
    if (!carryIn || !secondXor || !secondAnd || !same(or.sources || [], [firstAnd.id, secondAnd.id])) return null;
    const sumOut = outputs.find(o => o.sources?.[0] === secondXor.id);
    const carryOut = outputs.find(o => o.sources?.[0] === or.id);
    if (!sumOut || !carryOut) return null;
    const pinValue = id => Boolean(pins.find(p => p.id === id)?.value);
    const a = pinValue(firstXor.sources[0]), b = pinValue(firstXor.sources[1]), cin = pinValue(carryIn.id);
    const s1 = a !== b, c1 = a && b, sum = s1 !== cin, c2 = s1 && cin, cout = c1 || c2;
    const p = id => ({id, type: id.startsWith('I') ? 'INPUT' : 'OUTPUT', x: 0, value: false, label: id});
    const inputPins = firstXor.sources.map(id => pins.find(x => x.id === id)).concat(pins.find(x => x.id === carryIn.id));
    const makeHalf = (ins, xor, andGate, sumId, carryId, sumValue, carryValue) => ({
      ...plan,
      pins: [...ins.map(id => ({id, type: 'INPUT', value: pinValue(id), label: id})),
        {id: sumId, type: 'OUTPUT', value: sumValue, label: sumId},
        {id: carryId, type: 'OUTPUT', value: carryValue, label: carryId}],
      steps: [ins.map(id => ({id, type: 'INPUT', sources: []})), {...xor, sources: [...xor.sources]}, {...andGate, sources: [...andGate.sources]},
        {id: sumId, type: 'OUTPUT', sources: [xor.id]}, {id: carryId, type: 'OUTPUT', sources: [andGate.id]}].flat(),
    });
    const h1 = halfAdder(makeHalf(firstXor.sources, firstXor, firstAnd, 'S1', 'C1', s1, c1));
    const h2 = halfAdder(makeHalf([firstXor.id, carryIn.id], secondXor, secondAnd, sumOut.id, 'C2', sum, c2));
    const orPlan = {...plan, pins: [
      {id: 'C1', type: 'INPUT', value: c1, label: 'C1'}, {id: 'C2', type: 'INPUT', value: c2, label: 'C2'},
      {id: carryOut.id, type: 'OUTPUT', value: cout, label: carryOut.id}],
      steps: [{id: 'C1', type: 'INPUT', sources: []}, {id: 'C2', type: 'INPUT', sources: []},
        {...or, sources: ['C1', 'C2']}, {id: carryOut.id, type: 'OUTPUT', sources: [or.id]}]};
    const orLayout = twoInputGate(orPlan, 'OR');
    if (!h1 || !h2 || !orLayout) return null;
    const blocks = h1.blocks.filter(b => b.id !== 'minecraft:redstone_lamp');
    for (const b of h2.blocks) {
      if (b.id === 'minecraft:lever' || b.id === 'minecraft:redstone_lamp') continue;
      addUnique(blocks, {...b, x: b.x + 40});
    }
    for (const b of orLayout.blocks) {
      if (b.id === 'minecraft:lever') continue;
      addUnique(blocks, {...b, x: b.x + 75});
    }
    addUnique(blocks, block(56, 1, 0, 'redstone_lamp', {lit: String(sum)}));
    // Carry-in lever and its bus feed the second half-adder.
    addUnique(blocks, block(35, 0, 4, 'smooth_stone'));
    addUnique(blocks, block(35, 0, 5, 'lever', {face: 'wall', facing: 'south', powered: String(cin)}));
    wire(blocks, 35, 4);
    for (let x = 36; x <= 47; x++) wire(blocks, x, 4);
    // S1 feeds the first input of the translated second half-adder.
    for (let z = -1; z >= -4; z--) wire(blocks, 15, z);
    signalPath(blocks, 16, -4, 41, -4);
    // C1 and C2 feed the translated final OR gate on separate rows.
    for (let z = -1; z >= -2; z--) wire(blocks, 30, z);
    signalPath(blocks, 31, -2, 76, -2);
    for (let z = 1; z <= 2; z++) wire(blocks, 70, z);
    signalPath(blocks, 71, 2, 76, 2);
    validateStructure(blocks);
    validateStructure(blocks);
    return {mode: 'physical-full-adder-v1', blocks, chain: inputs.map(s => ({id: s.id, type: s.type})).concat(gates.map(s => ({id: s.id, type: s.type})), outputs.map(s => ({id: s.id, type: s.type}))) };
  }



  function addDisplayFrame(blocks, lampXs, z = 2) {
    const min = Math.min(...lampXs) - 2, max = Math.max(...lampXs) + 2;
    for (let x = min; x <= max; x++) {
      addUnique(blocks, block(x, 0, z, 'smooth_stone'));
      addUnique(blocks, block(x, 2, z, 'smooth_stone'));
      addUnique(blocks, block(x, 1, z, 'black_concrete'));
    }
    for (const x of [min, max]) addUnique(blocks, block(x, 1, z, 'smooth_stone'));
    return {kind: 'lamp-bar', x: min, z, width: max - min + 1, lampXs};
  }

  // One full adder per floor. Keep the rising bus outside the tile (|z| <= 10).
  const floorPitch = 5;
  function carryRoute(offset, y, stacked) {
    const route = [];
    // Repeater facing points back toward the source in Java Edition.
    function cell(x, rise, z, facing) {
      x += offset;
      route.push(block(x,y+rise,z,'smooth_stone'));
      route.push(facing
        ? block(x,y+rise+1,z,'repeater',{facing,delay:'1',locked:'false',powered:'false'})
        : block(x,y+rise+1,z,'redstone_wire'));
    }
    // Start after Cout (86, 1, 0), finish before the next Cin bus (38, 1, 4).
    for (let z=1; z<=13; z++) cell(86,0,z,[2,11].includes(z) && 'north');
    const target = stacked ? 38 : 138;
    const step = stacked ? -1 : 1;
    for (let x=86+step; x!==target+step; x+=step) {
      const rise = stacked ? Math.min(floorPitch,Math.max(0,77-x)) : 0;
      const refresh = Math.abs(x-86)%12 === 6;
      cell(x,rise,13,refresh && (stacked ? 'east' : 'west'));
    }
    for (let z=12; z>=5; z--) cell(target,stacked ? floorPitch : 0,z,z===6 && 'south');
    return route;
  }

  function rippleAdder(plan) {
    const stacked = plan.adderLayout !== 'linear';
    const {steps, pins} = plan;
    // Presets created by the editor use generated IDs (n1, n2, ...). Their
    // stable labels are the signal names, so topology matching must resolve
    // every source through both the ID and the display name.
    const byId = new Map(steps.map(s => [s.id, s]));
    const byName = new Map(steps.map(s => [s.name || s.id, s]));
    const stepName = id => byId.get(id)?.name || id;
    const inputs = steps.filter(s => s.type === 'INPUT');
    const outputs = steps.filter(s => s.type === 'OUTPUT');
    const bitNumbers = [...byName.keys()].flatMap(name => { const match = /^A(\d+)$/.exec(name); return match ? [Number(match[1])] : []; });
    const width = bitNumbers.length ? Math.max(...bitNumbers) + 1 : 0;
    if (width < 1 || width > 20 || inputs.length !== 1 + width * 2 || outputs.length !== 1 + width || !byName.has('Cin')) return null;
    for (let i = 0; i < width; i++) {
      if (!['A' + i, 'B' + i, 'XOR' + i, 'SUM' + i, 'AND' + i + 'a', 'AND' + i + 'b', 'OR' + i, 'S' + i].every(id => byName.has(id))) return null;
    }
    if (!byName.has('Cout')) return null;

    const inputValue = label => {
      const pin = pins.find(p => p.id === label || p.label === label);
      return Boolean(pin?.value);
    };
    const blocks = [], chain = [];
    let carry = inputValue('Cin');
    for (let i = 0; i < width; i++) {
      const carryLabel = 'CarryIn' + i;
      const aLabel = 'A' + i, bLabel = 'B' + i;
      const firstXor = byName.get('XOR' + i);
      const firstAnd = byName.get('AND' + i + 'a');
      const secondXor = byName.get('SUM' + i);
      const secondAnd = byName.get('AND' + i + 'b');
      const orGate = byName.get('OR' + i);
      const sumOut = byName.get('S' + i);
      const sourceLabel = id => stepName(id);
      const remapFirst = id => sourceLabel(id) === aLabel ? aLabel : sourceLabel(id) === bLabel ? bLabel : sourceLabel(id);
      const remapCarry = id => sourceLabel(id) === (i ? 'OR' + (i - 1) : 'Cin') ? carryLabel : sourceLabel(id);
      const xor1Id = 'XOR1_' + i, xor2Id = 'XOR2_' + i;
      const and1Id = 'AND1_' + i, and2Id = 'AND2_' + i, orId = 'OR_' + i;
      const carryStep = {id: carryLabel, type: 'INPUT', sources: []};
      const tileSteps = [
        {id: aLabel, type: 'INPUT', sources: []},
        {id: bLabel, type: 'INPUT', sources: []},
        carryStep,
        {...firstXor, id: xor1Id, sources: firstXor.sources.map(remapFirst)},
        {...secondXor, id: xor2Id, sources: secondXor.sources.map(id => sourceLabel(id) === sourceLabel(firstXor.id) ? xor1Id : remapCarry(id))},
        {...firstAnd, id: and1Id, sources: firstAnd.sources.map(remapFirst)},
        {...secondAnd, id: and2Id, sources: secondAnd.sources.map(id => sourceLabel(id) === sourceLabel(firstXor.id) ? xor1Id : remapCarry(id))},
        {...orGate, id: orId, sources: [and1Id, and2Id]},
        {id: sumOut.id, type: 'OUTPUT', sources: [xor2Id]},
        {id: 'CarryOut' + i, type: 'OUTPUT', sources: [orId]},
      ];
      const a = inputValue(aLabel), b = inputValue(bLabel);
      const s1 = a !== b, c1 = a && b;
      const sum = s1 !== carry, c2 = s1 && carry, cout = c1 || c2;
      const tilePins = [
        {id: aLabel, type: 'INPUT', value: a, label: aLabel},
        {id: bLabel, type: 'INPUT', value: b, label: bLabel},
        {id: carryLabel, type: 'INPUT', value: carry, label: carryLabel},
        {id: sumOut.id, type: 'OUTPUT', value: sum, label: sumOut.name || sumOut.id},
        {id: 'CarryOut' + i, type: 'OUTPUT', value: cout, label: 'CarryOut' + i},
      ];
      const tile = fullAdder({...plan, pins: tilePins, steps: tileSteps});
      if (!tile) return null;
      const offset = stacked ? 0 : i * 100;
      const base = stacked ? floorPitch * i : 0;
      for (const b0 of tile.blocks) {
        // Every bit keeps its A/B controls. Only the carry-in lever is replaced
        // by the physical bus from the preceding bit.
        if (i > 0 && b0.id === 'minecraft:lever' && b0.x === 35 && b0.z === 5) continue;
        if (b0.id === 'minecraft:redstone_lamp' && b0.x === 87 && i < width - 1) continue;
        const placed = {...b0, x:b0.x + offset, y:b0.y + base};
        if (b0.id === 'minecraft:redstone_torch' && b0.properties.facing)
          placed.id = 'minecraft:redstone_wall_torch';
        if (b0.id === 'minecraft:repeater' && b0.properties.facing === 'east')
          placed.properties = {...b0.properties, facing:'west'};
        blocks.push(placed);
      }
      chain.push(...tile.chain.map(x => ({...x, id: x.id + '_bit' + i})));
      if (i < width-1) blocks.push(...carryRoute(offset,base,stacked));
      carry = cout;
    }
    validateStructure(blocks);
    return {mode: 'physical-ripple-adder-v1', blocks, chain,
      ...(stacked ? {floors: {count:width, pitch:floorPitch}} : {})};
  }

  // Lower a serial chain of binary gates into adjacent physical gate tiles.
  // The first gate has two levers. Every later gate keeps its second lever and
  // receives the previous gate output through a real dust bus.
  function serialBinaryChain(plan) {
    const {steps, pins} = plan;
    const byId = new Map(steps.map(s => [s.id, s]));
    const inputs = steps.filter(s => s.type === 'INPUT');
    const outputs = steps.filter(s => s.type === 'OUTPUT');
    const gates = steps.filter(s => ['AND', 'OR', 'NAND', 'NOR', 'XOR', 'XNOR', 'NOT'].includes(s.type));
    const binaryCount = gates.filter(s => s.type !== 'NOT').length;
    if (outputs.length !== 1 || gates.length < 2 || (gates.length === 2 && gates.some(s => s.type === 'NOT')) || inputs.length !== binaryCount + 1 ||
        steps.length !== inputs.length + gates.length + outputs.length) return null;
    const output = outputs[0];
    if (!output.sources || output.sources.length !== 1) return null;
    const gateSet = new Set(gates);
    const parents = new Map();
    for (const gate of gates) {
      if (!gate.sources || gate.sources.length !== (gate.type === 'NOT' ? 1 : 2)) return null;
      const gateParents = gate.sources.map(id => byId.get(id));
      if (gateParents.some(s => !s || (!gateSet.has(s) && s.type !== 'INPUT'))) return null;
      const upstreamGates = gateParents.filter(s => gateSet.has(s));
      if (upstreamGates.length > 1) return null;
      parents.set(gate, upstreamGates[0] || null);
    }
    const tail = byId.get(output.sources[0]);
    if (!gateSet.has(tail)) return null;
    const order = [];
    let current = tail;
    while (current) {
      order.unshift(current);
      current = parents.get(current) || null;
      if (order.length > gates.length) return null;
    }
    if (order.length !== gates.length || parents.get(order[0]) !== null) return null;
    for (let i = 1; i < order.length; i++) if (parents.get(order[i]) !== order[i - 1]) return null;
    const usedInputs = [];
    for (const gate of order) {
      const inputSources = gate.sources.map(id => byId.get(id)).filter(s => s?.type === 'INPUT');
      const expectedInputs = gate.type === 'NOT' ? (gate === order[0] ? 1 : 0) : (gate === order[0] ? 2 : 1);
      if (inputSources.length !== expectedInputs) return null;
      usedInputs.push(...inputSources);
    }
    if (new Set(usedInputs).size !== inputs.length) return null;

    const pinValue = id => Boolean(pins.find(p => p.id === id)?.value);
    const tileFactory = (type, a, b, out, aValue, bValue, outValue) => {
      const base = [
        {id: 'I1', type: 'INPUT', sources: []}, {id: 'I2', type: 'INPUT', sources: []},
        {id: 'G', type, sources: ['I1', 'I2']}, {id: 'O', type: 'OUTPUT', sources: ['G']},
      ];
      const tilePins = [
        {id: 'I1', type: 'INPUT', value: aValue, label: a},
        {id: 'I2', type: 'INPUT', value: bValue, label: b},
        {id: 'O', type: 'OUTPUT', value: outValue, label: out},
      ];
      if (type === 'NOT') {
        const blocks = notGate(1, 0, 0);
        addUnique(blocks, block(3, 0, 0, 'smooth_stone'));
        addUnique(blocks, block(3, 1, 0, 'redstone_wire'));
        addUnique(blocks, block(4, 0, 0, 'smooth_stone'));
        addUnique(blocks, block(4, 1, 0, 'redstone_lamp', {lit: String(Boolean(outValue))}));
        validateStructure(blocks);
        return {mode: 'physical-not-tile-v1', blocks, chain: []};
      }
      const tilePlan = {pins: tilePins, steps: base};
      const result = type === 'XOR' ? xorFourNor(tilePlan) : type === 'XNOR' ? appendPostInverter(xorFourNor(asXorPlan(tilePlan)), 16, outValue) : ['AND', 'NAND'].includes(type) ? twoInputDeMorgan(tilePlan, type) : twoInputGate(tilePlan, type);
      return result;
    };
    const inputZ = type => type === 'NOT' ? 0 : ['XOR', 'XNOR'].includes(type) ? -4 : ['AND', 'NAND'].includes(type) ? -3 : -2;
    const outputX = type => type === 'NOT' ? 3 : type === 'XNOR' ? 19 : type === 'XOR' ? 15 : type === 'OR' ? 11 : type === 'NAND' ? 14 : 7;
    const width = type => outputX(type) + 1;
    const blocks = [], chain = [];
    let previous = null, nextOffset = 0;
    for (let i = 0; i < order.length; i++) {
      const gate = order[i];
      const inputSteps = gate.sources.map(id => byId.get(id)).filter(s => s.type === 'INPUT');
      const second = inputSteps[0];
      const first = i === 0 ? inputSteps[0] : previous;
      const aValue = i === 0 ? pinValue(first.id) : Boolean(previous.value);
      const bValue = second ? pinValue(second.id) : false;
      const gateValue = gate.type === 'NOT' ? !aValue : gate.type === 'AND' ? aValue && bValue : gate.type === 'OR' ? aValue || bValue : gate.type === 'NAND' ? !(aValue && bValue) : gate.type === 'NOR' ? !(aValue || bValue) : gate.type === 'XNOR' ? aValue === bValue : aValue !== bValue;
      const tile = tileFactory(gate.type, first.id, second?.id || '', gate.id, aValue, bValue, gateValue);
      if (!tile) return null;
      const offset = nextOffset;
      for (const item of tile.blocks) {
        // For every tile after the first, I1 is the incoming bus. Remove only
        // that tile's first lever and leave its second input as a control.
        const firstLeverZ = gate.type === 'NOT' ? -1 : inputZ(gate.type) + 1;
        if (i > 0 && item.id === 'minecraft:lever' && item.x === 0 && item.z === firstLeverZ) continue;
        addUnique(blocks, {...item, x: item.x + offset});
      }
      if (i > 0) {
        const entryZ = inputZ(gate.type);
        addUnique(blocks, block(offset, 0, entryZ, 'smooth_stone'));
        addUnique(blocks, block(offset, 1, entryZ, 'redstone_wire'));
        for (let z = 1; z !== entryZ; z += entryZ > 1 ? 1 : -1) wire(blocks, offset, z);
      }
      chain.push({id: gate.id, type: gate.type});
      if (i < order.length - 1) {
        const endX = offset + outputX(gate.type);
        const targetOffset = offset + width(gate.type) + 10;
        addUnique(blocks, block(endX, 0, 1, 'smooth_stone'));
        addUnique(blocks, block(endX, 1, 1, 'redstone_wire'));
        signalPath(blocks, endX, 1, targetOffset, 1);
        nextOffset = targetOffset;
      }
      previous = {...gate, value: gateValue};
    }
    validateStructure(blocks);
    return {mode: 'physical-serial-chain-v1', blocks, chain: chain.concat([{id: output.id, type: 'OUTPUT'}])};
  }

  // Lower a fan-in expression tree with shared signal fan-out.
  // Every accepted branch is wired with real redstone dust and color-coded
  // module bases for easier inspection in the generated world.
  function expressionTree(plan) {
    const {steps, pins} = plan;
    const byId = new Map(steps.map(s => [s.id, s]));
    const outputs = steps.filter(s => s.type === 'OUTPUT');
    const gates = new Set(steps.filter(s => ['NOT', 'AND', 'OR', 'NAND', 'NOR', 'XOR'].includes(s.type)));
    const inputs = new Set(steps.filter(s => s.type === 'INPUT'));
    if (outputs.length !== 1 || !outputs[0].sources || outputs[0].sources.length !== 1 || !gates.size) return null;
    const hasBranch = [...gates].some(g => (g.sources || []).map(id => byId.get(id)).filter(s => gates.has(s)).length > 1);
    const root = byId.get(outputs[0].sources[0]);
    if (!root || !gates.has(root)) return null;
    const references = new Map(steps.map(s => [s, 0]));
    for (const gate of gates) for (const source of gate.sources || []) {
      const step = byId.get(source);
      if (!step) return null;
      references.set(step, (references.get(step) || 0) + 1);
    }
    const hasFanout = [...references.values()].some(count => count > 1);
    if (!hasBranch && !hasFanout && !plan.forceExpressionTree) return null;

    const pinValue = id => Boolean(pins.find(p => p.id === id)?.value);
    const outputX = type => type === 'NOT' ? 3 : type === 'XNOR' ? 19 : type === 'XOR' ? 15 : type === 'OR' ? 11 : type === 'NAND' ? 14 : 7;
    const inputZ = type => type === 'NOT' ? 0 : ['XOR', 'XNOR'].includes(type) ? -4 : ['AND', 'NAND'].includes(type) ? -3 : -2;
    const gateWidth = type => outputX(type) + 1;
    const gateTile = (type, aValue, bValue, outValue) => {
      if (type === 'NOT') {
        const blocks = notGate(1, 0, 0);
        addUnique(blocks, block(3, 0, 0, 'smooth_stone'));
        addUnique(blocks, block(3, 1, 0, 'redstone_wire'));
        addUnique(blocks, block(4, 0, 0, 'smooth_stone'));
        addUnique(blocks, block(4, 1, 0, 'redstone_lamp', {lit: String(Boolean(outValue))}));
        validateStructure(blocks);
        return blocks;
      }
      const tilePlan = {
        pins: [
          {id: 'I1', type: 'INPUT', value: aValue, label: 'I1'},
          {id: 'I2', type: 'INPUT', value: bValue, label: 'I2'},
          {id: 'O', type: 'OUTPUT', value: outValue, label: 'O'},
        ],
        steps: [
          {id: 'I1', type: 'INPUT', sources: []}, {id: 'I2', type: 'INPUT', sources: []},
          {id: 'G', type, sources: ['I1', 'I2']}, {id: 'O', type: 'OUTPUT', sources: ['G']},
        ],
      };
      const result = type === 'XOR' ? xorFourNor(tilePlan) : type === 'XNOR' ? appendPostInverter(xorFourNor(asXorPlan(tilePlan)), 16, outValue) : ['AND', 'NAND'].includes(type) ? twoInputDeMorgan(tilePlan, type) : twoInputGate(tilePlan, type);
      return result?.blocks || null;
    };
    const measure = new Map();
    const visiting = new Set();
    function size(step) {
      if (measure.has(step)) return measure.get(step);
      if (visiting.has(step)) throw Error('物理红石表达式存在环路');
      visiting.add(step);
      let result;
      if (inputs.has(step)) result = {width: 2, span: 10};
      else if (!gates.has(step)) throw Error('物理红石表达式包含未支持模块');
      else {
        const sources = (step.sources || []).map(id => byId.get(id));
        if (sources.length !== (step.type === 'NOT' ? 1 : 2)) throw Error('物理红石表达式门输入数量不正确');
        const childSizes = sources.map(size);
        result = step.type === 'NOT'
          ? {width: childSizes[0].width + 10 + gateWidth('NOT'), span: childSizes[0].span + 20}
          : {width: Math.max(childSizes[0].width, childSizes[1].width) + 10 + gateWidth(step.type), span: childSizes[0].span + childSizes[1].span + 20};
      }
      visiting.delete(step); measure.set(step, result); return result;
    }
    let rootSize;
    try { rootSize = size(root); } catch { return null; }
    const blocks = [], chain = [];
    const inputPorts = new Map();
    const builtOutputs = new Map();
    function addInput(step, x, z) {
      addUnique(blocks, block(x, 0, z, 'cyan_concrete'));
      addUnique(blocks, block(x, 0, z - 1, 'lever', {face: 'wall', facing: 'north', powered: String(pinValue(step.id))}));
      wire(blocks, x, z);
      wire(blocks, x + 1, z);
      return {x: x + 1, z};
    }
    function build(step, baseX, centerZ) {
      if (builtOutputs.has(step)) return {...builtOutputs.get(step), width: measure.get(step).width};
      if (inputs.has(step)) {
        const result = {x: addInput(step, baseX, centerZ).x, z: centerZ, width: 2, value: pinValue(step.id)};
        builtOutputs.set(step, result);
        inputPorts.set(step.id, {x: result.x, z: result.z});
        return result;
      }
      const sources = step.sources.map(id => byId.get(id));
      const childSizes = sources.map(size);
      const parentX = step.type === 'NOT' ? baseX + childSizes[0].width + 10 : baseX + Math.max(childSizes[0].width, childSizes[1].width) + 10;
      const firstCenter = step.type === 'NOT' ? centerZ : centerZ - (childSizes[0].span / 2 + childSizes[1].span / 2 + 10);
      const secondCenter = step.type === 'NOT' ? centerZ : centerZ + (childSizes[0].span / 2 + childSizes[1].span / 2 + 10);
      const first = build(sources[0], baseX, firstCenter);
      const second = sources[1] ? build(sources[1], baseX, secondCenter) : null;
      const aValue = Boolean(first.value);
      const bValue = second ? Boolean(second.value) : false;
      const outValue = step.type === 'NOT' ? !aValue : step.type === 'AND' ? aValue && bValue : step.type === 'OR' ? aValue || bValue : step.type === 'NAND' ? !(aValue && bValue) : step.type === 'NOR' ? !(aValue || bValue) : step.type === 'XNOR' ? aValue === bValue : aValue !== bValue;
      const local = gateTile(step.type, aValue, bValue, outValue);
      if (!local) throw Error('物理红石门结构生成失败');
      const iz = inputZ(step.type), offsetZ = centerZ;
      const leverZs = step.type === 'NOT' ? [-1] : [iz - 1, -iz + 1];
      const colors = {NOT: 'magenta', AND: 'lime', OR: 'orange', NAND: 'red', NOR: 'blue', XOR: 'purple', XNOR: 'pink'};
      for (const item of local) {
        if (item.id === 'minecraft:lever' && leverZs.includes(item.z)) continue;
        const styled = item.id === 'minecraft:smooth_stone'
          ? {...item, id: 'minecraft:' + colors[step.type] + '_concrete'} : item;
        addUnique(blocks, {...styled, x: styled.x + parentX, z: styled.z + offsetZ});
      }
      const children = [first, second].filter(Boolean);
      children.forEach((child, i) => {
        const targetZ = offsetZ + (i ? -iz : iz);
        const routeZ = child.z + 1;
        addUnique(blocks, block(child.x, 0, routeZ, 'smooth_stone'));
        addUnique(blocks, block(child.x, 1, routeZ, 'redstone_wire'));
        signalPath(blocks, child.x, routeZ, parentX, routeZ);
        signalPath(blocks, parentX, routeZ, parentX, targetZ);
      });
      chain.push({id: step.id, type: step.type});
      const result = {x: parentX + outputX(step.type), z: centerZ, width: parentX + gateWidth(step.type) - baseX, value: outValue};
      builtOutputs.set(step, result);
      return result;
    }
    try { build(root, 0, 0); } catch { return null; }
    validateStructure(blocks);
    return {mode: 'physical-expression-tree-v1', blocks, chain: chain.concat([{id: outputs[0].id, type: 'OUTPUT'}]), size: rootSize, inputPorts};
  }

  // Place independent output trees side by side. Shared-input output banks are
  // deferred to the global bus planner so this path never creates duplicate
  // controls for one logical signal.
  function outputBank(plan) {
    const {steps, pins} = plan;
    const byId = new Map(steps.map(s => [s.id, s]));
    const outputs = steps.filter(s => s.type === 'OUTPUT');
    if (outputs.length < 2) return null;
    const roots = outputs.map(o => byId.get(o.sources?.[0])).filter(Boolean);
    if (roots.length !== outputs.length) return null;
    const usedBy = new Map();
    const collect = (step, set = new Set()) => {
      if (!step || set.has(step)) return set;
      set.add(step);
      for (const id of step.sources || []) collect(byId.get(id), set);
      return set;
    };
    const trees = roots.map(root => collect(root));
    const all = new Set([...steps]);
    const union = new Set(), inputRefs = new Map();
    for (const tree of trees) {
      for (const step of tree) {
        // Shared gates are deliberately expanded into separate physical banks.
        // This keeps every output independently inspectable while preserving the
        // same Boolean result and avoids crossing redstone buses.
        union.add(step);
        if (step.type === 'INPUT') inputRefs.set(step, (inputRefs.get(step) || 0) + 1);
      }
    }
    if (union.size !== all.size - outputs.length) return null;
    const blocks = [], chain = [];
    const inputPorts = new Map();
    let zOffset = 0;
    for (let i = 0; i < outputs.length; i++) {
      const tree = trees[i];
      const subSteps = [...tree, outputs[i]];
      const subPins = pins.filter(pin => subSteps.some(step => step.id === pin.id));
      const result = expressionTree({...plan, forceExpressionTree: true, steps: subSteps, pins: subPins});
      if (!result || !result.inputPorts) return null;
      const minZ = Math.min(...result.blocks.map(b => b.z)), maxZ = Math.max(...result.blocks.map(b => b.z));
      const shift = zOffset - minZ;
      const local = result.blocks.map(item => ({...item, z: item.z + shift}));
      for (const [inputId, port] of result.inputPorts) {
        const target = {x: port.x, z: port.z + shift};
        const existing = inputPorts.get(inputId);
        if (existing) {
          const leverX = target.x - 1, leverZ = target.z - 1;
          for (let j = local.length - 1; j >= 0; j--) if (local[j].id === 'minecraft:lever' && local[j].x === leverX && local[j].z === leverZ) local.splice(j, 1);
          signalPath(blocks, existing.x, existing.z, target.x, target.z);
        } else inputPorts.set(inputId, target);
      }
      for (const item of local) addUnique(blocks, item);
      chain.push(...result.chain.map(item => ({...item, bank: i})));
      zOffset = shift + maxZ + 21;
    }
    validateStructure(blocks);
    return {mode: 'physical-output-bank-v1', blocks, chain};
  }

  function normalizeBlocks(blocks) {
    const map = new Map(blocks.map(b => [`${b.x},${b.y},${b.z}`, b]));
    const connects = b => {
      const neighbor = (dx, dz) => map.get(`${b.x + dx},${b.y},${b.z + dz}`);
      const canConnect = item => item && ['minecraft:redstone_wire', 'minecraft:repeater', 'minecraft:comparator', 'minecraft:redstone_wall_torch', 'minecraft:redstone_torch'].includes(item.id);
      const dir = (dx,dz) => {
        if (canConnect(neighbor(dx,dz))) return 'side';
        if (map.has(`${b.x+dx},${b.y},${b.z+dz}`) &&
            map.get(`${b.x+dx},${b.y+1},${b.z+dz}`)?.id === 'minecraft:redstone_wire' &&
            !map.has(`${b.x},${b.y+1},${b.z}`)) return 'up';
        if (!neighbor(dx,dz) && map.get(`${b.x+dx},${b.y-1},${b.z+dz}`)?.id === 'minecraft:redstone_wire') return 'side';
        return 'none';
      };
      return {north:dir(0,-1),east:dir(1,0),south:dir(0,1),west:dir(-1,0)};
    };
    return blocks.map(b => b.id === 'minecraft:redstone_wire'
      ? {...b, properties: {...connects(b), power: String(b.properties?.power ?? 0)}} : b);
  }

  function validateElectricalContinuity(blocks) {
    const map = new Map(blocks.map(b => [`${b.x},${b.y},${b.z}`, b]));
    const get = (x, y, z) => map.get(`${x},${y},${z}`);
    const conductive = item => item && ['minecraft:redstone_wire', 'minecraft:repeater', 'minecraft:comparator', 'minecraft:redstone_torch', 'minecraft:redstone_wall_torch', 'minecraft:redstone_lamp', 'minecraft:lever'].includes(item.id);
    for (const b of blocks) {
      if (b.id === 'minecraft:redstone_wire') {
        const neighbors = [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[0,1,0],[0,-1,0], ...[1,-1].flatMap(dy=>[[1,dy,0],[-1,dy,0],[0,dy,1],[0,dy,-1]])];
        if (!neighbors.some(([dx, dy, dz]) => conductive(get(b.x + dx, b.y + dy, b.z + dz))))
          throw Error('红石线路出现孤立红石粉：' + `${b.x},${b.y},${b.z}`);
      }
      if (b.id === 'minecraft:repeater') {
        const facing = b.properties?.facing;
        const axis = facing === 'east' ? [1, 0] : facing === 'west' ? [-1, 0] : facing === 'south' ? [0, 1] : [0, -1];
        const before = get(b.x - axis[0], b.y, b.z - axis[1]);
        const after = get(b.x + axis[0], b.y, b.z + axis[1]);
        const gateOutput = facing === 'west' && before?.id === 'minecraft:orange_concrete' &&
          get(before.x+1,before.y,before.z)?.id === 'minecraft:redstone_wall_torch';
        if ((!conductive(before) && !gateOutput) || !conductive(after)) throw Error('中继器缺少完整前后线路：' + `${b.x},${b.y},${b.z}`);
      }
    }
    return true;
  }

  function decoder2(plan) {
    const {steps, pins} = plan;
    const byId = new Map(steps.map(step => [step.id, step]));
    const decoder = steps.find(step => step.type === 'DECODER2');
    const outputs = steps.filter(step => step.type === 'OUTPUT');
    if (!decoder || outputs.length !== 4 || steps.filter(step => step.type === 'DECODER2').length !== 1 ||
        !decoder.sources || decoder.sources.length !== 2 || steps.some(step => !['INPUT', 'DECODER2', 'OUTPUT'].includes(step.type))) return null;
    const [a, b] = decoder.sources.map(id => byId.get(id));
    if (!a || !b || a.type !== 'INPUT' || b.type !== 'INPUT' || outputs.some(output => output.sources?.[0] !== decoder.id || !output.sourceOutputPorts?.[0])) return null;
    const outputByPort = new Map(outputs.map(output => [output.sourceOutputPorts[0], output]));
    if (!['Y0', 'Y1', 'Y2', 'Y3'].every(port => outputByPort.has(port))) return null;
    const nA = {id: decoder.id + '_notA', type: 'NOT', sources: [a.id]};
    const nB = {id: decoder.id + '_notB', type: 'NOT', sources: [b.id]};
    const terms = [
      {id: decoder.id + '_y0', type: 'AND', sources: [nA.id, nB.id]},
      {id: decoder.id + '_y1', type: 'AND', sources: [nA.id, b.id]},
      {id: decoder.id + '_y2', type: 'AND', sources: [a.id, nB.id]},
      {id: decoder.id + '_y3', type: 'AND', sources: [a.id, b.id]},
    ];
    const expandedOutputs = ['Y0', 'Y1', 'Y2', 'Y3'].map((port, i) => ({...outputByPort.get(port), sources: [terms[i].id], sourceOutputPorts: ['Y']}));
    const expanded = [a, b, nA, nB, ...terms, ...expandedOutputs];
    const result = outputBank({...plan, steps: expanded, pins});
    return result ? {...result, mode: 'physical-decoder2-v1', module: 'DECODER2'} : null;
  }

  function mux2(plan) {
    const {steps, pins} = plan;
    const byId = new Map(steps.map(step => [step.id, step]));
    const mux = steps.find(step => step.type === 'MUX2');
    const output = steps.find(step => step.type === 'OUTPUT');
    if (!mux || !output || steps.filter(step => step.type === 'MUX2').length !== 1 || steps.filter(step => step.type === 'OUTPUT').length !== 1 ||
        !mux.sources || mux.sources.length !== 3 || output.sources?.[0] !== mux.id || steps.some(step => !['INPUT', 'MUX2', 'OUTPUT'].includes(step.type))) return null;
    const [a, b, select] = mux.sources.map(id => byId.get(id));
    if (!a || !b || !select || [a, b, select].some(step => step.type !== 'INPUT')) return null;
    const nSelect = {id: mux.id + '_notS', type: 'NOT', sources: [select.id]};
    const aTerm = {id: mux.id + '_aTerm', type: 'AND', sources: [a.id, nSelect.id]};
    const bTerm = {id: mux.id + '_bTerm', type: 'AND', sources: [b.id, select.id]};
    const or = {id: mux.id + '_or', type: 'OR', sources: [aTerm.id, bTerm.id]};
    const expanded = [a, b, select, nSelect, aTerm, bTerm, or, {...output, sources: [or.id]}];
    const expandedPins = pins.map(pin => {
      if (pin.id === mux.id) return {...pin, id: or.id};
      return pin;
    });
    const result = expressionTree({...plan, steps: expanded, pins: expandedPins, forceExpressionTree: true});
    return result ? {...result, mode: 'physical-mux2-v1', module: 'MUX2'} : null;
  }

  // Reusable physical modules share one dispatch contract. Each module first
  // checks whether the logical plan matches its shape and returns null when it
  // does not. New composite modules can be added here without changing the
  // generic gate compiler below.
  const moduleCatalog = Object.freeze({
    MUX2: {label: '2:1 多路选择器', inputs: 3, outputs: 1, compile: mux2},
    DECODER2: {label: '2-to-4 译码器', inputs: 2, outputs: 4, compile: decoder2},
    HALF_ADDER: {label: '半加器', inputs: 2, outputs: 2, compile: halfAdder},
    FULL_ADDER: {label: '全加器', inputs: 3, outputs: 2, compile: fullAdder},
    RIPPLE_ADDER: {label: '进位加法器', inputs: '1 + 2n', outputs: 'n + 1', compile: rippleAdder},
  });
  function compileModule(name, plan) {
    const module = moduleCatalog[name];
    if (!module) throw Error('未知物理模块：' + name);
    return module.compile(plan);
  }

  // Lower composite nodes anywhere in the topologically ordered graph. A
  // reference is a pair (node id, output port), not just a node id: decoder
  // outputs are different signals. Ordinary primitive nodes retain their IDs.
  function expandCompositeModules(plan) {
    if (!plan.steps.some(step => step.type === 'MUX2' || step.type === 'DECODER2')) return null;
    const occupied = new Set(plan.steps.map(step => step.id));
    const refs = new Map(), expanded = [], generated = new Set();
    let next = 0;
    const primitive = (type, sources) => {
      let id;
      do { id = '__physical_' + next++; } while (occupied.has(id));
      occupied.add(id); generated.add(id);
      expanded.push({id, type, sources, sourcePorts: type === 'NOT' ? ['A'] : ['A', 'B'],
        sourceOutputPorts: sources.map(() => 'Y')});
      return id;
    };
    for (const step of plan.steps) {
      const sources = (step.sources || []).map((id, i) => {
        const port = step.sourceOutputPorts?.[i] || 'Y';
        const source = refs.get(id)?.get(port);
        if (source === undefined) throw Error('物理红石模块端口无法解析：' + id + '.' + port);
        return source;
      });
      if (step.type === 'MUX2') {
        if (sources.length !== 3) throw Error('MUX2 需要三个输入端口');
        const [a, b, select] = sources;
        const nSelect = primitive('NOT', [select]);
        const left = primitive('AND', [a, nSelect]);
        const right = primitive('AND', [b, select]);
        refs.set(step.id, new Map([['Y', primitive('OR', [left, right])]]));
      } else if (step.type === 'DECODER2') {
        if (sources.length !== 2) throw Error('DECODER2 需要两个输入端口');
        const [a, b] = sources;
        const nA = primitive('NOT', [a]), nB = primitive('NOT', [b]);
        refs.set(step.id, new Map([
          ['Y0', primitive('AND', [nA, nB])],
          ['Y1', primitive('AND', [nA, b])],
          ['Y2', primitive('AND', [a, nB])],
          ['Y3', primitive('AND', [a, b])],
        ]));
      } else {
        expanded.push({...step, sources, sourceOutputPorts: sources.map(() => 'Y')});
        refs.set(step.id, new Map([['Y', step.id]]));
      }
    }
    // A decoder need not have all four outputs wired. Discard only generated
    // gates unused by any retained node, preserving the original editor graph.
    const needed = new Set();
    for (const step of expanded.slice().reverse()) {
      if (!generated.has(step.id) || needed.has(step.id))
        for (const source of step.sources) needed.add(source);
    }
    return {...plan, steps: expanded.filter(step => !generated.has(step.id) || needed.has(step.id))};
  }

  // A composed graph uses a dedicated row per signal. Horizontal signal buses
  // stay at ground level. Each consumer has separate elevated input tracks,
  // crossing intervening buses without electrically joining them. Every gate
  // is a real NOR (or inverter) built from a powered solid block and wall torch.
  function composedLayout(plan) {
    const lowered = [], aliases = new Map(), used = new Set(plan.steps.map(s => s.id));
    let serial = 0;
    const emit = (type, sources, id) => {
      if (id === undefined) {
        do { id = '__nor_' + serial++; } while (used.has(id));
        used.add(id);
      }
      lowered.push({id, type, sources});
      return id;
    };
    const inv = a => emit('NOR', [a]);
    const nor = (a, b) => emit('NOR', [a, b]);
    for (const step of plan.steps) {
      const sources = step.sources.map(id => aliases.get(id));
      if (sources.some(id => id === undefined)) throw Error('物理红石模块图未按依赖排序');
      const [a, b] = sources;
      let id;
      switch (step.type) {
        case 'INPUT': case 'OUTPUT': id = emit(step.type, sources, step.id); break;
        case 'NOT': id = emit('NOR', [a], step.id); break;
        case 'NOR': id = emit('NOR', [a,b], step.id); break;
        case 'OR': id = emit('NOR', [nor(a,b)], step.id); break;
        case 'AND': id = emit('NOR', [inv(a),inv(b)], step.id); break;
        case 'NAND': id = emit('NOR', [nor(inv(a),inv(b))], step.id); break;
        case 'XOR': case 'XNOR': {
          const t = nor(a,b), u = nor(a,t), v = nor(b,t);
          id = step.type === 'XNOR' ? emit('NOR', [u,v], step.id)
            : emit('NOR', [nor(u,v)], step.id);
          break;
        }
        default: throw Error('物理红石模块包含尚未支持的门：' + step.type);
      }
      aliases.set(step.id, id);
    }
    if (lowered.length > 96) throw Error('展开后的物理电路超过 96 个节点，请拆分后导出');
    const blocks = new Map(), rows = new Map(), taps = new Map(), values = new Map();
    const outputs = [];
    const put = (x,y,z,id,properties={}) => {
      const item = block(x,y,z,id,properties), k = key(item);
      const before = blocks.get(k);
      if (before && (before.id !== item.id || JSON.stringify(before.properties) !== JSON.stringify(item.properties))) throw Error('模块布线方块冲突：' + k);
      if (!before) blocks.set(k,item);
      if (blocks.size > 60000) throw Error('物理红石布线超过 60000 方块，请拆分后导出');
    };
    const dust = (x,y,z, color='smooth_stone') => {
      put(x,y-1,z,color); put(x,y,z,'redstone_wire');
    };
    // Minecraft's repeater facing is toward its input, opposite signal flow.
    const refresh = (x,y,z, facing, powered) => {
      put(x,y-1,z,'smooth_stone');
      put(x,y,z,'repeater',{facing,delay:'1',locked:'false',powered:String(powered)});
    };
    const pins = new Map(plan.pins.map(pin => [pin.id,pin]));
    for (const [i,step] of lowered.entries()) {
      const z = i*16, x = i*16;
      rows.set(step.id,{z,start:step.type === 'INPUT' ? 1 : x+10});
      if (step.type === 'INPUT') {
        const value = !!pins.get(step.id)?.value;
        values.set(step.id,value);
        put(0,0,z,'cyan_concrete');
        put(0,0,z-1,'lever',{face:'wall',facing:'north',powered:String(value)});
        // A lever attaches to the cyan block and powers the dust on top.
        put(0,1,z,'redstone_wire'); dust(1,1,z);
        continue;
      }
      const value = step.type === 'OUTPUT' ? values.get(step.sources[0]) : !step.sources.some(id=>values.get(id));
      values.set(step.id,value);
      for (const [j,id] of step.sources.entries()) {
        const source = rows.get(id), track = x+j*4;
        if (!source || track <= source.start || source.z >= z) throw Error('物理红石模块依赖错误');
        if (!taps.has(id)) taps.set(id,[]);
        taps.get(id).push(track);
        const signal = values.get(id);
        // A repeater isolates the branch from the source trunk. The two ramps
        // rise/drop one block per cell; the bridge is 4 blocks above the buses.
        refresh(track,1,source.z+1,'north',signal);
        dust(track,1,source.z+2);
        for (let k=3;k<=6;k++) dust(track,k-1,source.z+k);
        for (let zz=source.z+7;zz<=z-7;zz++) {
          if ((zz-source.z-7)%8===2 && zz<z-7) refresh(track,5,zz,'north',signal);
          else dust(track,5,zz);
        }
        for (let k=6;k>=3;k--) dust(track,k-2,z-k);
        dust(track,1,z-2);
        refresh(track,1,z-1,'north',signal);
      }
      for (let xx=x;xx<=x+6;xx++) dust(xx,1,z);
      // Feed the solid gate block (or output lamp) with an isolated repeater.
      refresh(x+7,1,z,'west',step.type==='OUTPUT' ? value : !value);
      put(x+8,0,z,'smooth_stone');
      if (step.type==='OUTPUT') {
        put(x+8,1,z,'redstone_lamp',{lit:String(value)});
        outputs.push({id:step.id,x:x+8,y:1,z});
      } else {
        put(x+8,1,z,'orange_concrete');
        put(x+9,1,z,'redstone_wall_torch',{facing:'east',lit:String(value)});
        dust(x+10,1,z);
      }
    }
    for (const [id,tracks] of taps) {
      const {z,start}=rows.get(id), end=Math.max(...tracks);
      const targets=new Set(tracks);
      let last=start;
      for (let x=start+1;x<=end;x++) {
        // Keep branch junctions as dust; the next cell can refresh the bus.
        if (x-last>=10 && !targets.has(x) && x<end) {
          refresh(x,1,z,'west',values.get(id)); last=x;
        } else dust(x,1,z);
      }
    }
    const result=[...blocks.values()];
    // Seed and propagate initial dust power through the actual placed tracks.
    // No scoreboard/tick simulation is added to the world.
    const at = (x,y,z) => blocks.get(`${x},${y},${z}`);
    const powered = new Map(), queue = [];
    const seed = (b,strength) => {
      if (b?.id !== 'minecraft:redstone_wire' || strength <= (powered.get(b) || 0)) return;
      powered.set(b,strength); queue.push(b);
    };
    for (const b of result) {
      if (b.id==='minecraft:lever' && b.properties.powered==='true') seed(at(b.x,b.y+1,b.z+1),15);
      if (b.id==='minecraft:redstone_wall_torch' && b.properties.lit==='true') seed(at(b.x+1,b.y,b.z),15);
      if (b.id==='minecraft:repeater' && b.properties.powered==='true') {
        const [dx,dz]=b.properties.facing==='west' ? [1,0] : [0,1];
        seed(at(b.x+dx,b.y,b.z+dz),15);
      }
    }
    for (let i=0;i<queue.length;i++) {
      const b=queue[i], strength=powered.get(b)-1;
      for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const next=at(b.x+dx,b.y,b.z+dz);
        if (next?.id==='minecraft:redstone_wire') seed(next,strength);
        else if (next && !at(b.x,b.y+1,b.z)) seed(at(b.x+dx,b.y+1,b.z+dz),strength);
        else if (!next) seed(at(b.x+dx,b.y-1,b.z+dz),strength);
      }
    }
    for (const b of result) if (b.id==='minecraft:redstone_wire') b.properties.power=String(powered.get(b)||0);
    // A powered repeater must actually receive a nonzero signal; reject a
    // too-long or accidentally joined route rather than writing a bad save.
    for (const b of result) if (b.id==='minecraft:repeater') {
      const [dx,dz]=b.properties.facing==='west' ? [-1,0] : [0,-1];
      const strength=powered.get(at(b.x+dx,b.y,b.z+dz))||0;
      if ((strength>0)!==(b.properties.powered==='true')) throw Error('物理红石模块信号强度校验失败：'+key(b));
    }
    validateStructure(result);
    validateElectricalContinuity(result);
    return {mode:'physical-composite-v1',blocks:result,chain:lowered.map(({id,type})=>({id,type})),outputs};
  }

  function compile(plan) {
    const {steps, pins} = plan;
    const byId = new Map(steps.map(s => [s.id, s]));
    const byName = new Map(steps.map(s => [s.name || s.id, s]));
    const outputs = steps.filter(s => s.type === 'OUTPUT');
    const inputs = steps.filter(s => s.type === 'INPUT');
    const decoder = compileModule('DECODER2', plan);
    if (decoder) return decoder;
    const mux = compileModule('MUX2', plan);
    if (mux) return mux;
    const expanded = expandCompositeModules(plan);
    if (expanded) return composedLayout(expanded);
    const ripple = compileModule('RIPPLE_ADDER', plan);
    if (ripple) return ripple;
    const full = compileModule('FULL_ADDER', plan);
    if (full) return full;
    const half = compileModule('HALF_ADDER', plan);
    if (half) return half;
    const bank = outputBank(plan);
    if (bank) return bank;
    const serial = serialBinaryChain(plan);
    if (serial) return serial;
    const tree = expressionTree(plan);
    if (tree) return tree;
    const terminal = outputs.length === 1 ? byId.get(outputs[0].sources?.[0]) : null;
    const postNot = terminal?.type === 'NOT' && terminal.sources?.length === 1;
    const gateForPost = postNot ? byId.get(terminal.sources[0]) : null;
    const coreSteps = postNot ? steps.filter(s => s.id !== terminal.id).map(s => s.type === 'OUTPUT' ? {...s, sources: [gateForPost.id]} : s) : steps;
    const corePlan = postNot ? {...plan, steps: coreSteps} : plan;
    const twoInput = (coreSteps.some(s => ['NOR', 'OR', 'AND', 'NAND', 'XOR', 'XNOR'].includes(s.type))) && inputs.length === 2 && outputs.length === 1;
    if (twoInput) {
      const gate = coreSteps.find(s => ['NOR', 'OR', 'AND', 'NAND', 'XOR', 'XNOR'].includes(s.type));
      const result = gate.type === 'XOR' ? xorFourNor(corePlan) : gate.type === 'XNOR' ? appendPostInverter(xorFourNor(asXorPlan(corePlan)), 16, pins.find(p => p.id === outputs[0].id)?.value) : ['AND', 'NAND'].includes(gate.type) ? twoInputDeMorgan(corePlan, gate.type) : twoInputGate(corePlan, gate.type);
      if (result) {
        if (!postNot) return result;
        const anchors = {NOR: 8, OR: 12, AND: 11, NAND: 15, XNOR: 20};
        if (gate.type !== 'XOR' && anchors[gate.type]) return appendPostInverter(result, anchors[gate.type], pins.find(p => p.id === outputs[0].id)?.value);
      }
    }
    if (inputs.length !== 1 || outputs.length !== 1)
      throw Error('物理红石暂不支持这种拓扑或线性链路。当前支持线性 NOT 链、二输入基础门、串接多级二输入门，以及半加器、全加器和四位进位加法器');
    const chain = [];
    let current = outputs[0];
    while (current) {
      chain.unshift(current);
      if (current.type === 'INPUT') break;
      if (!current.sources || current.sources.length !== 1)
        throw Error('物理红石线性链路要求每个模块只有一个上游输入');
      current = byId.get(current.sources[0]);
      if (!current) throw Error('物理红石链路不完整');
      if (chain.length > steps.length) throw Error('物理红石链路存在环路');
    }
    if (chain[0].type !== 'INPUT' || chain.some(s => !['INPUT', 'NOT', 'OUTPUT'].includes(s.type)))
      throw Error('物理红石线性链路只支持 INPUT、NOT、OUTPUT');
    if (chain.length !== steps.length)
      throw Error('物理红石线性链路要求所有模块都位于同一条链路上');

    const pin = id => pins.find(p => p.id === id);
    const blocks = [];
    const spacing = 4;
    chain.forEach((step, i) => {
      const x = i * spacing;
      if (step.type === 'INPUT') {
        const p = pin(step.id);
        blocks.push(block(x, 0, 0, 'smooth_stone'));
        blocks.push(block(x, 0, -1, 'lever', {face: 'wall', facing: 'north', powered: String(Boolean(p?.value))}));
        blocks.push(block(x + 1, 0, 0, 'smooth_stone'));
        blocks.push(block(x, 1, 0, 'redstone_wire'));
        blocks.push(block(x + 1, 1, 0, 'redstone_wire'));
      } else if (step.type === 'NOT') {
        blocks.push(...notGate(x, 0, 0));
      } else {
        const p = pin(step.id);
        blocks.push(block(x - 1, 1, 0, 'redstone_wire'));
        blocks.push(block(x, 0, 0, 'smooth_stone'));
        blocks.push(block(x, 1, 0, 'redstone_lamp', {lit: String(Boolean(p?.value))}));
      }
    });
    // Bridge each stage with grounded redstone dust. Gate cells themselves are
    // reserved for the torch or lamp, so the bridge never overwrites a device.
    const maxX = (chain.length - 1) * spacing;
    for (let x = 0; x <= maxX; x++) {
      if (!blocks.some(b => b.x === x && b.y === 0 && b.z === 0)) blocks.push(block(x, 0, 0, 'smooth_stone'));
    }
    const reserved = new Set(chain.map((step, i) => step.type === 'NOT' ? i * spacing : step.type === 'OUTPUT' ? i * spacing : null).filter(x => x !== null));
    for (let x = 1; x < maxX; x++) {
      if (!reserved.has(x) && !blocks.some(b => b.x === x && b.y === 1 && b.z === 0)) blocks.push(block(x, 1, 0, 'redstone_wire'));
    }
    validateStructure(blocks);
    return {mode: 'physical-linear-v1', blocks, chain: chain.map(s => ({id: s.id, type: s.type}))};
  }

  return {block, notGate, validateBlocks, validateStructure, validateElectricalContinuity, normalizeBlocks, compile, compileModule, moduleCatalog, expandCompositeModules, mux2, decoder2, twoInputGate, twoInputDeMorgan, xorFourNor, halfAdder, fullAdder, rippleAdder, serialBinaryChain, expressionTree, outputBank};
})();
if (typeof module !== 'undefined') module.exports = PhysicalRedstone;
