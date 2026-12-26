from dataclasses import dataclass, field


@dataclass(frozen=True)
class Gate:
    kind: str
    inputs: tuple[str, ...]
    output: str


@dataclass
class Circuit:
    inputs: list[str]
    outputs: list[str]
    gates: list[Gate] = field(default_factory=list)

    def add_gate(self, kind: str, inputs: list[str] | tuple[str, ...], output: str) -> "Circuit":
        self.gates.append(Gate(kind.upper(), tuple(inputs), output))
        return self

    def to_dict(self) -> dict:
        return {
            "inputs": list(self.inputs),
            "outputs": list(self.outputs),
            "gates": [
                {"kind": gate.kind, "inputs": list(gate.inputs), "output": gate.output}
                for gate in self.gates
            ],
        }

    @classmethod
    def from_dict(cls, data: dict) -> "Circuit":
        required = {"inputs", "outputs", "gates"}
        missing = required - set(data)
        if missing:
            raise ValueError(f"Missing circuit fields: {sorted(missing)}")
        circuit = cls(list(data["inputs"]), list(data["outputs"]))
        for gate in data["gates"]:
            circuit.add_gate(gate["kind"], gate["inputs"], gate["output"])
        return circuit
