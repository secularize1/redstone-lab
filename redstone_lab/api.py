from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from .expression import expression_to_circuit
from .simulator import evaluate, truth_table

app = FastAPI(title="Redstone Lab API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class CompileRequest(BaseModel):
    expression: str = Field(min_length=1)
    output: str = Field(default="Y", min_length=1)


class EvaluateRequest(CompileRequest):
    inputs: dict[str, int]


@app.get("/health")
def health():
    return {"status": "ok", "service": "redstone-lab"}


@app.post("/compile")
def compile_expression(request: CompileRequest):
    try:
        circuit = expression_to_circuit(request.expression, request.output)
        return {"circuit": circuit.to_dict()}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/evaluate")
def evaluate_expression(request: EvaluateRequest):
    try:
        circuit = expression_to_circuit(request.expression, request.output)
        return {"outputs": evaluate(circuit, request.inputs)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/truth-table")
def expression_truth_table(request: CompileRequest):
    try:
        circuit = expression_to_circuit(request.expression, request.output)
        return {"rows": truth_table(circuit)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
