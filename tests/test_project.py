from redstone_lab.modules import full_adder
from redstone_lab.project import load_project, save_project
from redstone_lab.simulator import evaluate


def test_project_file_round_trip(tmp_path):
    path = tmp_path / "full_adder.rsl.json"
    save_project(full_adder(), path, "Full Adder")
    name, circuit = load_project(path)
    assert name == "Full Adder"
    assert evaluate(circuit, {"A": 1, "B": 1, "Cin": 0}) == {"S": 0, "Cout": 1}
