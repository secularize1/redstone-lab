from redstone_lab.modules import half_adder, full_adder
from redstone_lab.simulator import evaluate, truth_table


def test_half_adder_truth_table():
    table = truth_table(half_adder())
    assert [(r["S"], r["C"]) for r in table] == [(0, 0), (1, 0), (1, 0), (0, 1)]


def test_full_adder_truth_table():
    table = truth_table(full_adder())
    assert [(r["S"], r["Cout"]) for r in table] == [
        (0, 0), (1, 0), (1, 0), (0, 1),
        (1, 0), (0, 1), (0, 1), (1, 1),
    ]


def test_full_adder_sample():
    assert evaluate(full_adder(), {"A": 1, "B": 0, "Cin": 1}) == {"S": 0, "Cout": 1}


def test_four_bit_ripple_carry_adder():
    from redstone_lab.modules import ripple_carry_adder
    from redstone_lab.simulator import evaluate

    circuit = ripple_carry_adder(4)
    for a in range(16):
        for b in range(16):
            result = evaluate(circuit, {**{f"A{i}": (a >> i) & 1 for i in range(4)},
                                        **{f"B{i}": (b >> i) & 1 for i in range(4)},
                                        "Cin": 0})
            value = sum(result[f"S{i}"] << i for i in range(4)) + (result["Cout"] << 4)
            assert value == a + b


def test_circuit_json_round_trip():
    from redstone_lab.circuit import Circuit
    original = full_adder("bit0")
    restored = Circuit.from_dict(original.to_dict())
    assert restored.to_dict() == original.to_dict()
    assert evaluate(restored, {"bit0.A": 1, "bit0.B": 1, "bit0.Cin": 0}) == {
        "bit0.S": 0,
        "bit0.Cout": 1,
    }
