from fastapi.testclient import TestClient
from redstone_lab.api import app

client = TestClient(app)


def test_health():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_evaluate_endpoint():
    response = client.post("/evaluate", json={
        "expression": "A ^ B",
        "inputs": {"A": 1, "B": 0},
    })
    assert response.status_code == 200
    assert response.json() == {"outputs": {"Y": 1}}
