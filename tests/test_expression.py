from redstone_lab.expression import expression_to_circuit
from redstone_lab.simulator import evaluate, truth_table


def test_expression_precedence_and_xor():
    circuit = expression_to_circuit("A ^ B & C")
    assert circuit.inputs == ["A", "B", "C"]
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                result = evaluate(circuit, {"A": a, "B": b, "C": c})["Y"]
                assert result == (a ^ (b & c))


def test_expression_not_and_parentheses():
    circuit = expression_to_circuit("!(A | B) & C")
    assert len(truth_table(circuit)) == 8
    assert evaluate(circuit, {"A": 0, "B": 0, "C": 1})["Y"] == 1
    assert evaluate(circuit, {"A": 1, "B": 0, "C": 1})["Y"] == 0
