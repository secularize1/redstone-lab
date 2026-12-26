from itertools import product
from .circuit import Circuit
from .gates import apply_gate


def validate(circuit: Circuit) -> None:
    names = set(circuit.inputs)
    if len(names) != len(circuit.inputs):
        raise ValueError("Duplicate circuit input")
    outputs = set()
    for gate in circuit.gates:
        if gate.output in names or gate.output in outputs:
            raise ValueError(f"Duplicate signal: {gate.output}")
        if gate.kind == "NOT" and len(gate.inputs) != 1:
            raise ValueError("NOT requires one input")
        outputs.add(gate.output)
    available = set(circuit.inputs)
    remaining = list(circuit.gates)
    while remaining:
        progressed = False
        for gate in remaining[:]:
            if all(name in available for name in gate.inputs):
                available.add(gate.output)
                remaining.remove(gate)
                progressed = True
        if not progressed:
            raise ValueError("Circuit has an unresolved input or cycle")
    missing = set(circuit.outputs) - available
    if missing:
        raise ValueError(f"Missing outputs: {sorted(missing)}")


def evaluate(circuit: Circuit, inputs: dict[str, int]) -> dict[str, int]:
    validate(circuit)
    if set(inputs) != set(circuit.inputs):
        raise ValueError("Input names do not match circuit inputs")
    signals = {name: int(bool(value)) for name, value in inputs.items()}
    for gate in circuit.gates:
        signals[gate.output] = apply_gate(gate.kind, [signals[name] for name in gate.inputs])
    return {name: signals[name] for name in circuit.outputs}


def truth_table(circuit: Circuit) -> list[dict[str, int]]:
    rows = []
    for bits in product((0, 1), repeat=len(circuit.inputs)):
        values = dict(zip(circuit.inputs, bits))
        values.update(evaluate(circuit, values))
        rows.append(values)
    return rows
