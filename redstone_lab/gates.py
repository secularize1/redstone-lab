def apply_gate(kind: str, values: list[int]) -> int:
    kind = kind.upper()
    bits = [int(bool(value)) for value in values]
    if kind == "NOT":
        if len(bits) != 1:
            raise ValueError("NOT requires one input")
        return 1 - bits[0]
    if kind == "AND":
        return int(all(bits))
    if kind == "OR":
        return int(any(bits))
    if kind == "XOR":
        return sum(bits) % 2
    if kind == "NAND":
        return 1 - int(all(bits))
    if kind == "NOR":
        return 1 - int(any(bits))
    raise ValueError(f"Unknown gate kind: {kind}")
