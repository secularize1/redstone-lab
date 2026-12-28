// Shared by the browser editor and the headless tests.
const defs = {
  INPUT:  { inputs: [], outputs: ['Y'] },
  OUTPUT: { inputs: ['A'], outputs: [], run: a => a },
  NOT:    { inputs: ['A'], outputs: ['Y'], run: a => 1 - a },
  AND:    { inputs: ['A', 'B'], outputs: ['Y'], run: (a, b) => a & b },
  OR:     { inputs: ['A', 'B'], outputs: ['Y'], run: (a, b) => a | b },
  XOR:    { inputs: ['A', 'B'], outputs: ['Y'], run: (a, b) => a ^ b },
  XNOR:   { inputs: ['A', 'B'], outputs: ['Y'], run: (a, b) => 1 - (a ^ b) },
  NAND:   { inputs: ['A', 'B'], outputs: ['Y'], run: (a, b) => 1 - (a & b) },
  NOR:    { inputs: ['A', 'B'], outputs: ['Y'], run: (a, b) => 1 - (a | b) },
  MUX2:   { inputs: ['A', 'B', 'S'], outputs: ['Y'], run: (a, b, select) => select ? b : a },
  DECODER2: { inputs: ['A', 'B'], outputs: ['Y0', 'Y1', 'Y2', 'Y3'], run: (a, b) => [Number(!a && !b), Number(!a && b), Number(a && !b), Number(a && b)] },
};

function compileCircuit(nodes, wires) {
  const inputs = nodes.filter(n => n.type === 'INPUT');
  const outputs = nodes.filter(n => n.type === 'OUTPUT');
  const issues = new Set();
  if (!inputs.length) issues.add('缺少输入端');
  if (!outputs.length) issues.add('缺少输出端');

  const steps = new Map();
  for (const { id, type } of nodes) {
    if (steps.has(id)) {
      issues.add(`模块编号 ${id} 重复`);
      steps.get(id).invalid = true;
      continue;
    }
    const def = Object.hasOwn(defs, type) ? defs[type] : null;
    if (!def) issues.add(`模块 ${id} 的类型 ${type} 无法识别`);
    steps.set(id, { id, type, name: nodes.find(n => n.id === id)?.name || id, def, ports: new Map(), outputPorts: new Map(), invalid: !def });
  }

  for (const { from, to } of wires) {
    const source = steps.get(from?.id);
    const target = steps.get(to?.id);
    if (!target?.def?.inputs.includes(to?.name) || (to.kind && to.kind !== 'in')) {
      issues.add(`连线目标 ${to?.id}.${to?.name} 不是有效的输入端口`);
      continue;
    }
    if (target.ports.has(to.name)) {
      issues.add(`${target.type} ${to.id} 的输入 ${to.name} 重复接线`);
      target.invalid = true;
    }
    if (!source?.def?.outputs.includes(from?.name) || (from.kind && from.kind !== 'out')) {
      issues.add(`${target.type} ${to.id} 的输入 ${to.name} 接到了无效输出 ${from?.id}.${from?.name}`);
      target.invalid = true;
    }
    target.ports.set(to.name, source);
    target.outputPorts.set(to.name, from.name);
  }

  for (const step of steps.values()) {
    step.sources = [];
    step.sourcePorts = [];
    step.sourceOutputPorts = [];
    for (const port of step.def?.inputs ?? []) {
      if (!step.ports.has(port)) {
        issues.add(`${step.type} ${step.id} 的输入 ${port} 未连接`);
        step.invalid = true;
      }
      const source = step.ports.get(port);
      if (source) { step.sources.push(source); step.sourcePorts.push(port); step.sourceOutputPorts.push(step.outputPorts.get(port) || 'Y'); }
    }
  }

  // Follow incoming wires once. Only the active portion of a back edge is
  // a cycle. Downstream gates inherit null without being reported as cyclic.
  const order = [];
  const done = new Set();
  const active = new Set();
  for (const start of steps.values()) {
    if (done.has(start)) continue;
    const path = [start];
    while (path.length) {
      const step = path.at(-1);
      active.add(step);
      const next = step.sources.find(s => !done.has(s) && !active.has(s));
      if (next) {
        path.push(next);
        continue;
      }
      for (const source of step.sources) {
        if (!active.has(source)) continue;
        const cycle = path.slice(path.indexOf(source)).reverse();
        issues.add('检测到组合逻辑环路：' + [source, ...cycle].map(s => s.id).join(' → '));
        step.invalid = true;
      }
      active.delete(step);
      done.add(step);
      order.push(path.pop());
    }
  }

  function evaluate(signals = {}) {
    const values = Object.create(null);
    for (const { id, type, def, sources, sourceOutputPorts, invalid } of order) {
      if (invalid || sources.some(s => values[s.id] === null)) {
        values[id] = null;
      } else if (type === 'INPUT') {
        values[id] = Number(Object.hasOwn(signals, id) && Boolean(signals[id]));
      } else {
        values[id] = def.run(...sources.map((source, i) => {
          const value = values[source.id];
          if (Array.isArray(value)) return value[source.def.outputs.indexOf(sourceOutputPorts?.[i] || 'Y')];
          return value;
        }));
      }
    }
    return values;
  }

  // Expose the same topological order to exporters without sharing the live graph.
  const stepsInOrder = order.map(({id, type, name, sources, sourcePorts, sourceOutputPorts}) => ({id, type, name, sources: sources.map(s => s.id), sourcePorts: sourcePorts ? [...sourcePorts] : [], sourceOutputPorts: sourceOutputPorts ? [...sourceOutputPorts] : []}));
  return { inputs, outputs, evaluate, issues: [...issues], steps: stepsInOrder };
}

if (typeof module !== 'undefined') module.exports = { defs, compileCircuit };
