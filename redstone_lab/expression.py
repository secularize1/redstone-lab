from __future__ import annotations
from dataclasses import dataclass
import re
from .circuit import Circuit

_TOKEN = re.compile(r"\s*(?:(?P<name>[A-Za-z_][A-Za-z0-9_]*)|(?P<op>[!~&|^()]))")

@dataclass(frozen=True)
class _Node:
    op: str
    left: str | "_Node"
    right: str | "_Node" | None = None


def _tokens(text: str) -> list[str]:
    result, pos = [], 0
    while pos < len(text):
        match = _TOKEN.match(text, pos)
        if not match:
            raise ValueError(f"Unexpected expression text at position {pos}")
        result.append(match.group("name") or match.group("op"))
        pos = match.end()
    return result


class _Parser:
    def __init__(self, tokens: list[str]):
        self.tokens, self.pos = tokens, 0

    def peek(self) -> str | None:
        return self.tokens[self.pos] if self.pos < len(self.tokens) else None

    def take(self, expected: str | None = None) -> str:
        token = self.peek()
        if token is None or (expected is not None and token != expected):
            raise ValueError(f"Expected {expected or 'token'}")
        self.pos += 1
        return token

    def parse(self) -> str | _Node:
        value = self.parse_or()
        if self.peek() is not None:
            raise ValueError(f"Unexpected token: {self.peek()}")
        return value

    def parse_or(self):
        value = self.parse_xor()
        while self.peek() == "|":
            self.take()
            value = _Node("OR", value, self.parse_xor())
        return value

    def parse_xor(self):
        value = self.parse_and()
        while self.peek() == "^":
            self.take()
            value = _Node("XOR", value, self.parse_and())
        return value

    def parse_and(self):
        value = self.parse_unary()
        while self.peek() == "&":
            self.take()
            value = _Node("AND", value, self.parse_unary())
        return value

    def parse_unary(self):
        if self.peek() in ("!", "~"):
            self.take()
            return _Node("NOT", self.parse_unary())
        if self.peek() == "(":
            self.take("(")
            value = self.parse_or()
            self.take(")")
            return value
        token = self.peek()
        if token is None or token in {"|", "^", "&", ")"}:
            raise ValueError("Expected variable")
        return self.take()


def expression_to_circuit(expression: str, output: str = "Y") -> Circuit:
    tokens = _tokens(expression)
    tree = _Parser(tokens).parse()
    inputs = sorted({t for t in tokens if t.isidentifier()})
    circuit = Circuit(inputs, [output])
    counter = 0

    def emit(node):
        nonlocal counter
        if isinstance(node, str):
            return node
        left = emit(node.left)
        right = emit(node.right) if node.right is not None else None
        name = f"_e{counter}"
        counter += 1
        circuit.add_gate(node.op, [left] if right is None else [left, right], name)
        return name

    source = emit(tree)
    if source != output:
        circuit.add_gate("OR", [source, source], output)
    return circuit
