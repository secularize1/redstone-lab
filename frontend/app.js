const API_BASE = window.REDSTONE_LAB_API || "http://127.0.0.1:8000";
const expressionInput = document.querySelector("#expression");
const compileButton = document.querySelector("#compile");
const inputsBox = document.querySelector("#inputs");
const outputBox = document.querySelector("#output");
const outputLabel = document.querySelector("#output-label");
const table = document.querySelector("#truth-table");
const errorBox = document.querySelector("#error");
const rowCount = document.querySelector("#row-count");
let circuit = null;
let values = {};

async function request(path, body) {
  const response = await fetch(`${API_BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.detail || "请求失败");
  return data;
}

function renderInputs() {
  inputsBox.innerHTML = "";
  circuit.inputs.forEach(name => {
    const card = document.createElement("button");
    card.className = `input-card ${values[name] ? "active" : ""}`;
    card.innerHTML = `<b>${values[name] || 0}</b><span>${name}</span>`;
    card.addEventListener("click", () => { values[name] = values[name] ? 0 : 1; renderInputs(); updateOutput(); });
    inputsBox.appendChild(card);
  });
}

function renderTable(rows) {
  const columns = [...circuit.inputs, ...circuit.outputs];
  table.innerHTML = `<thead><tr>${columns.map(column => `<th>${column}</th>`).join("")}</tr></thead>`;
  const body = document.createElement("tbody");
  rows.forEach(row => {
    const tr = document.createElement("tr");
    if (circuit.inputs.every(name => row[name] === values[name])) tr.className = "current";
    tr.innerHTML = columns.map(column => `<td>${row[column]}</td>`).join("");
    body.appendChild(tr);
  });
  table.appendChild(body);
  rowCount.textContent = `${rows.length} 组输入`;
}

async function updateOutput() {
  try {
    const data = await request("/evaluate", { expression: expressionInput.value, inputs: values });
    outputBox.textContent = Object.values(data.outputs).join(", ");
  } catch (error) { outputBox.textContent = "—"; errorBox.textContent = error.message; }
}

async function compile() {
  errorBox.textContent = "";
  try {
    const requestBody = { expression: expressionInput.value, output: "Y" };
    const [compiled, tableData] = await Promise.all([request("/compile", requestBody), request("/truth-table", requestBody)]);
    circuit = compiled.circuit;
    values = Object.fromEntries(circuit.inputs.map(name => [name, 0]));
    outputLabel.textContent = `输出 ${circuit.outputs.join(", ")}`;
    renderInputs(); renderTable(tableData.rows); await updateOutput();
  } catch (error) { errorBox.textContent = error.message; }
}
compileButton.addEventListener("click", compile);
expressionInput.addEventListener("keydown", event => { if (event.key === "Enter") compile(); });
compile();
