// Physical redstone compiler. This module emits real Minecraft blocks.
// The first verified lowering deliberately targets a single, linear chain:
// INPUT -> (NOT)* -> OUTPUT. Unsupported topologies fail closed.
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

  function compile(plan) {
    const {steps, pins} = plan;
    const byId = new Map(steps.map(s => [s.id, s]));
    const outputs = steps.filter(s => s.type === 'OUTPUT');
    const inputs = steps.filter(s => s.type === 'INPUT');
    if (inputs.length !== 1 || outputs.length !== 1)
      throw Error('物理红石首版只接受一条输入到输出的单线电路');
    const chain = [];
    let current = outputs[0];
    while (current) {
      chain.unshift(current);
      if (current.type === 'INPUT') break;
      if (!current.sources || current.sources.length !== 1)
        throw Error('物理红石首版只支持每个模块一个上游输入');
      current = byId.get(current.sources[0]);
      if (!current) throw Error('物理红石链路不完整');
      if (chain.length > steps.length) throw Error('物理红石链路存在环路');
    }
    if (chain[0].type !== 'INPUT' || chain.some(s => !['INPUT', 'NOT', 'OUTPUT'].includes(s.type)))
      throw Error('物理红石首版只支持 INPUT、NOT、OUTPUT');
    if (chain.length !== steps.length)
      throw Error('物理红石首版要求所有模块都位于同一条链路上');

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
    validateBlocks(blocks);
    return {mode: 'physical-linear-v1', blocks, chain: chain.map(s => ({id: s.id, type: s.type}))};
  }

  return {block, notGate, validateBlocks, compile};
})();
if (typeof module !== 'undefined') module.exports = PhysicalRedstone;
