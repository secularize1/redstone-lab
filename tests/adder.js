const node = (id, type) => ({ id, type, name: id });
const wire = (from, to, pin = 'A') => ({
  from: { id: from, kind: 'out', name: 'Y' },
  to: { id: to, kind: 'in', name: pin },
});

function adder() {
  const nodes = [node('Cin', 'INPUT')];
  const wires = [];
  let carry = 'Cin';
  for (let bit = 0; bit < 4; bit++) {
    const gate = (type, a, b) => {
      const id = 'g' + nodes.length;
      nodes.push(node(id, type));
      wires.push(wire(a, id), wire(b, id, 'B'));
      return id;
    };
    const a = 'A' + bit, b = 'B' + bit, sum = 'S' + bit;
    nodes.push(node(a, 'INPUT'), node(b, 'INPUT'), node(sum, 'OUTPUT'));
    const xor = gate('XOR', a, b);
    wires.push(wire(gate('XOR', xor, carry), sum));
    carry = gate('OR', gate('AND', a, b), gate('AND', xor, carry));
  }
  nodes.push(node('Cout', 'OUTPUT'));
  wires.push(wire(carry, 'Cout'));
  return {nodes, wires};
}

module.exports = {node, wire, adder};
