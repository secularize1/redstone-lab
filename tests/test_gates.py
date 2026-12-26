import pytest
from redstone_lab.gates import apply_gate

@pytest.mark.parametrize("kind,values,expected", [
    ("NOT", [0], 1), ("NOT", [1], 0),
    ("AND", [1, 1], 1), ("AND", [1, 0], 0),
    ("OR", [0, 1], 1), ("OR", [0, 0], 0),
    ("XOR", [0, 1], 1), ("XOR", [1, 1], 0),
    ("NAND", [1, 1], 0), ("NOR", [0, 0], 1),
])
def test_gate(kind, values, expected):
    assert apply_gate(kind, values) == expected
