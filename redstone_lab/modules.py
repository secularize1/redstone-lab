from .circuit import Circuit


def half_adder(prefix: str = "") -> Circuit:
    p = f"{prefix}." if prefix else ""
    return (Circuit([f"{p}A", f"{p}B"], [f"{p}S", f"{p}C"])
            .add_gate("XOR", [f"{p}A", f"{p}B"], f"{p}S")
            .add_gate("AND", [f"{p}A", f"{p}B"], f"{p}C"))


def full_adder(prefix: str = "") -> Circuit:
    p = f"{prefix}." if prefix else ""
    return (Circuit([f"{p}A", f"{p}B", f"{p}Cin"], [f"{p}S", f"{p}Cout"])
            .add_gate("XOR", [f"{p}A", f"{p}B"], f"{p}S1")
            .add_gate("XOR", [f"{p}S1", f"{p}Cin"], f"{p}S")
            .add_gate("AND", [f"{p}A", f"{p}B"], f"{p}C1")
            .add_gate("AND", [f"{p}S1", f"{p}Cin"], f"{p}C2")
            .add_gate("OR", [f"{p}C1", f"{p}C2"], f"{p}Cout"))


def ripple_carry_adder(width: int = 4) -> Circuit:
    """Build a width-bit adder with an explicit least-significant carry input."""
    if width < 1:
        raise ValueError("width must be positive")
    inputs = [f"A{i}" for i in range(width)] + [f"B{i}" for i in range(width)] + ["Cin"]
    outputs = [f"S{i}" for i in range(width)] + ["Cout"]
    circuit = Circuit(inputs, outputs)
    carry = "Cin"
    for i in range(width):
        s1 = f"X{i}"
        c1 = f"C{i}a"
        c2 = f"C{i}b"
        circuit.add_gate("XOR", [f"A{i}", f"B{i}"], s1)
        circuit.add_gate("XOR", [s1, carry], f"S{i}")
        circuit.add_gate("AND", [f"A{i}", f"B{i}"], c1)
        circuit.add_gate("AND", [s1, carry], c2)
        next_carry = "Cout" if i == width - 1 else f"C{i + 1}"
        circuit.add_gate("OR", [c1, c2], next_carry)
        carry = next_carry
    return circuit
