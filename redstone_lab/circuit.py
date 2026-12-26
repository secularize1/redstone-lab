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
