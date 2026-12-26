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
