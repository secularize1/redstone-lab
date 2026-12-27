const palette=["AND","OR","NOT","XOR","NAND","NOR","INPUT","OUTPUT"];
const state = {nodes: [], wires: [], next: 1, signals: {}, activePort: null, selected: null};
const view = {x: 0, y: 0};
function applyView(){const t=`translate(${view.x}px,${view.y}px)`;nodesEl.style.transform=t;wiresEl.style.transform=t}
const history = [], future = [];
const byId = id => document.getElementById(id);
const canvasEl = byId('canvas'), nodesEl = byId('nodes'), wiresEl = byId('wires');
const controlsEl = byId('controls'), table = byId('truth');
const ports = new Map();
let circuit, values;
let upstream = new Set();
let incoming = new Map();

function snapshot() {
  const {nodes, wires, next, signals} = state;
  return JSON.stringify({nodes, wires, next, signals});
}
function restore(raw) {
  Object.assign(state, JSON.parse(raw), {selected: null, activePort: null});
  render();
}
function record() {
  history.push(snapshot());
  if (history.length > 80) history.shift();
  future.length = 0;
}
function undo() {
  if (!history.length) return;
  future.push(snapshot());
  restore(history.pop());
}
function redo() {
  if (!future.length) return;
  history.push(snapshot());
  restore(future.pop());
}

// Presets and imported expressions build the whole graph before one render.
function appendNode(type, x, y, name) {
  const id = 'n' + state.next++;
  state.nodes.push({id, type, x, y, name: name || type + ' ' + id.slice(1)});
  return id;
}
function addNode(type) {
  record();
  // Fill free space in the current viewport first, then pan to the next free row.
  const left = -view.x + 20;
  const right = left + canvasEl.clientWidth - 168;
  let y = -view.y + 20, x = left;
  while (state.nodes.some(n => Math.abs(n.x - x) < 170 && Math.abs(n.y - y) < 105)) {
    x += 180;
    if (x > right) {
      x = left;
      y += 110;
    }
  }
  appendNode(type, x, y);
  render();
  applyView();
}

function portKey(id, kind, name) { return [id, kind, name].join(':'); }
function getPort(id, kind, name) {
  const el = ports.get(portKey(id, kind, name));
  if (!el) return null;
  const r = el.getBoundingClientRect(), c = canvasEl.getBoundingClientRect();
  return {x: r.left - c.left - view.x + r.width / 2,
          y: r.top - c.top - view.y + r.height / 2};
}
function connect(a, b) {
  if (a.kind !== 'out' || b.kind !== 'in') return;
  record();
  state.wires = state.wires.filter(w => w.to.id !== b.id || w.to.name !== b.name);
  state.wires.push({from: a, to: b});
  render();
}

function renderNode(n) {
  const el = document.createElement('div');
  el.className = 'node';
  el.style.left = n.x + 'px';
  el.style.top = n.y + 'px';
  el.dataset.id = n.id;
  const spec = defs[n.type];
  const port = (kind, pin) => {
    const key = escapeHtml(portKey(n.id, kind, pin));
    const button = '<button class="port ' + (kind === 'in' ? 'input' : 'output') +
      '" data-port="' + key + '" aria-label="' + key + '"></button>';
    const label = '<span class="port-label">' + pin + '</span>';
    return '<div>' + (kind === 'in' ? button + label : label + button) + '</div>';
  };
  el.innerHTML =
    '<div class="node-head"><span>' + n.type + '</span><span class="muted">' + escapeHtml(n.id) + '</span></div>' +
    '<div class="node-body"><div class="port-col">' + spec.inputs.map(p => port('in', p)).join('') + '</div>' +
      '<button class="probe"><span></span><b></b></button>' +
      '<div class="port-col">' + spec.outputs.map(p => port('out', p)).join('') + '</div></div>';
  const probe = el.querySelector('.probe');
  probe.querySelector('span').textContent = n.name;
  probe.title = '追踪 ' + n.name + ' 的信号';
  for (const p of el.querySelectorAll('.port')) ports.set(p.dataset.port, p);
  nodesEl.append(el);
}

function render() {
  cancelPort();
  circuit = compileCircuit(state.nodes, state.wires);
  incoming = new Map(state.nodes.map(n => [n.id, []]));
  for (const w of state.wires) incoming.get(w.to.id)?.push(w);
  nodesEl.replaceChildren();
  ports.clear();
  for (const n of state.nodes) renderNode(n);
  byId('emptyCanvas').hidden = state.nodes.length > 0;
  byId('gateCount').textContent = (state.nodes.length - circuit.inputs.length - circuit.outputs.length) + ' 个门';
  byId('expression').textContent = '尚未生成表达式';
  renderControls();
  refreshSignals(true);
  validate();
  byId('metricNodes').textContent = state.nodes.length;
  byId('metricWires').textContent = state.wires.length;
}

function drawWires() {
  wiresEl.replaceChildren();
  for (const w of state.wires) {
    const a = getPort(w.from.id, 'out', w.from.name);
    const b = getPort(w.to.id, 'in', w.to.name);
    if (!a || !b) continue;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const reach = Math.max(38, Math.abs(b.x - a.x) / 2);
    // Route feedback around the gate so a self-loop is visible on the canvas.
    const curve = w.from.id === w.to.id
      ? `C ${a.x + 75} ${a.y + 88}, ${b.x - 75} ${b.y + 88}, ${b.x} ${b.y}`
      : `C ${a.x + reach} ${a.y}, ${b.x - reach} ${b.y}, ${b.x} ${b.y}`;
    path.setAttribute('d', `M ${a.x} ${a.y} ${curve}`);
    path.setAttribute('class', 'wire');
    path.dataset.level = values[w.from.id] ?? '?';
    path.classList.toggle('dim', !!state.selected && !upstream.has(w.to.id));
    wiresEl.append(path);
  }
}

function showTrace(id) {
  state.selected = id;
  for (const button of byId('result').children) {
    button.setAttribute('aria-pressed', String(button.dataset.id === id));
  }
  upstream = new Set();
  const stack = id ? [id] : [];
  while (stack.length) {
    const next = stack.pop();
    if (upstream.has(next)) continue;
    upstream.add(next);
    for (const w of incoming.get(next) || []) stack.push(w.from.id);
  }
  for (const el of nodesEl.children) {
    const selected = el.dataset.id === id;
    el.classList.toggle('selected', selected);
    el.classList.toggle('dim', !!id && !upstream.has(el.dataset.id));
    el.querySelector('.probe').setAttribute('aria-pressed', String(selected));
  }
  drawWires();

  const n = state.nodes.find(node => node.id === id);
  byId('clearTrace').hidden = !n;
  const hint = byId('selectionHint');
  if (!n) {
    hint.textContent = '点选模块追踪上游信号，按住中键拖动画布';
    return;
  }
  const parts = defs[n.type].inputs.map(pin => {
    const wires = incoming.get(id).filter(w => w.to.name === pin);
    if (wires.length !== 1) return pin + (wires.length ? ' 重复接线' : ' 未连接');
    const source = state.nodes.find(node => node.id === wires[0].from.id);
    return pin + ' ← ' + (source?.name || '无效端口') + ' (' + (values[source?.id] ?? '?') + ')';
  });
  const label = n.name === n.type ? n.name : n.name + ' · ' + n.type;
  hint.textContent = [label, ...parts, (n.type === 'INPUT' ? '输入 ' : '输出 ') + (values[id] ?? '?')].join('    /    ');
}

function renderControls() {
  controlsEl.replaceChildren();
  const result = byId('result');
  result.replaceChildren();
  if (!circuit.outputs.length) result.textContent = '—';
  for (const n of circuit.outputs) {
    const button = document.createElement('button');
    button.dataset.id = n.id;
    button.title = '定位并追踪 ' + n.name;
    button.onclick = () => {
      cancelPort();
      if (state.selected === n.id) return showTrace(null);
      showTrace(n.id);
      // Leave room on the left for the upstream gates.
      canvasEl.scrollTo(n.x + 180 - canvasEl.clientWidth, n.y + 45 - canvasEl.clientHeight / 2);
      canvasEl.scrollIntoView({block: 'nearest'});
    };
    result.append(button);
  }
  if (!circuit.inputs.length) {
    controlsEl.innerHTML = '<p class="muted">添加 INPUT 组件作为开关。</p>';
    return;
  }
  for (const n of circuit.inputs) {
    const row = document.createElement('div');
    row.className = 'control-row';
    row.innerHTML = '<span></span><button class="toggle"></button>';
    row.firstChild.textContent = n.name;
    const button = row.lastChild;
    button.setAttribute('aria-label', '切换输入 ' + n.name);
    button.onclick = () => toggleInput(n.id);
    controlsEl.append(row);
  }
}

function toggleInput(id) {
  state.signals[id] = values[id] ? 0 : 1;
  refreshSignals();
}

// Only changes to the graph or the visible page require rebuilding the truth table.
function refreshSignals(rebuild = false) {
  values = circuit.evaluate(state.signals);
  for (const el of nodesEl.children) {
    const id = el.dataset.id;
    const level = values[id] ?? '?';
    el.dataset.level = level;
    el.querySelector('.probe b').textContent = level;
    for (const port of el.querySelectorAll('.port')) {
      const pin = port.dataset.port.split(':')[2];
      const sources = incoming.get(id).filter(w => w.to.name === pin);
      const value = port.classList.contains('output') ? level
        : sources.length === 1 ? values[sources[0].from.id] : null;
      port.dataset.level = value ?? '?';
      port.title = pin + ' = ' + port.dataset.level;
    }
  }
  circuit.inputs.forEach((n, i) => {
    const button = controlsEl.children[i].lastChild;
    button.textContent = values[n.id];
    button.classList.toggle('on', !!values[n.id]);
    button.setAttribute('aria-pressed', String(!!values[n.id]));
  });
  circuit.outputs.forEach((n, i) => {
    const button = byId('result').children[i];
    button.dataset.level = values[n.id] ?? '?';
    button.textContent = n.name + ' = ' + button.dataset.level;
  });
  showTrace(state.selected);
  const page = currentRow() / PAGE_SIZE;
  if (rebuild || page !== truthPage) renderTruth(page);
  else highlightRow();
}

const PAGE_SIZE = 512n;
let truthPage = 0n;
function currentRow() {
  return circuit.inputs.reduceRight((row, n) => 2n * row + BigInt(values[n.id] || 0), 0n);
}
function rowSignals(index) {
  const signals = Object.create(null);
  for (const n of circuit.inputs) {
    signals[n.id] = Number(index & 1n);
    index >>= 1n;
  }
  return signals;
}
function highlightRow() {
  table.querySelector('[aria-current]')?.removeAttribute('aria-current');
  const row = table.querySelector('[data-row="' + currentRow() + '"]');
  if (!row) return;
  row.setAttribute('aria-current', 'true');
  const box = table.parentElement;
  const offset = row.getBoundingClientRect().top - box.getBoundingClientRect().top;
  const header = table.tHead.offsetHeight;
  if (offset < header || offset + row.offsetHeight > box.clientHeight)
    box.scrollTop += offset - header;
}
function renderTruth(page) {
  truthPage = page;
  const {inputs, outputs, evaluate} = circuit;
  const pages = byId('truthPages');
  const hint = byId('truthHint');
  table.replaceChildren();
  pages.hidden = true;
  if (!inputs.length || !outputs.length) {
    byId('rowCount').textContent = '—';
    hint.textContent = '添加输入端和输出端后即可查看真值表。';
    return;
  }
  const count = 1n << BigInt(inputs.length);
  const start = page * PAGE_SIZE;
  const end = count < start + PAGE_SIZE ? count : start + PAGE_SIZE;
  byId('rowCount').textContent = count.toString() + ' 组';
  hint.textContent = '点击任意一行，将这组输入应用到画布。';
  if (count > PAGE_SIZE) {
    pages.hidden = false;
    byId('pageRange').textContent = (start + 1n) + ' – ' + end;
    byId('prevPage').disabled = start === 0n;
    byId('nextPage').disabled = end === count;
  }
  const names = [...inputs, ...outputs];
  table.classList.toggle('compact', names.length > 9);
  const heads = names.map(n => '<th scope="col">' + escapeHtml(n.name) + '</th>').join('');
  const rows = [];
  for (let i = start; i < end; i++) {
    const signals = rowSignals(i), out = evaluate(signals);
    const cells = names.map((n, col) => {
      const value = out[n.id] ?? '?';
      if (col === 0) return '<td><button aria-label="应用第 ' + (i+1n) + ' 组输入">' + value + '</button></td>';
      return col < inputs.length ? '<td>' + value + '</td>' :
        '<td data-level="' + value + '">' + value + '</td>';
    });
    rows.push('<tr data-row="' + i + '">' + cells.join('') + '</tr>');
  }
  table.innerHTML = '<thead><tr>' + heads + '</tr></thead><tbody>' + rows.join('') + '</tbody>';
  table.parentElement.scrollTop = 0;
  highlightRow();
}
table.addEventListener('click', e => {
  const row = e.target.closest('tr[data-row]');
  if (!row) return;
  state.signals = rowSignals(BigInt(row.dataset.row));
  refreshSignals();
});
byId('prevPage').onclick = () => renderTruth(truthPage - 1n);
byId('nextPage').onclick = () => renderTruth(truthPage + 1n);
byId('clearTrace').onclick = () => showTrace(null);
byId('tryHalf').onclick = () => preset('half');
canvasEl.addEventListener('click', e => {
  if (e.target.closest('.port, #emptyCanvas') || (movedNode && e.detail && e.target.closest('.node'))) return;
  cancelPort();
  const id = e.target.closest('.node')?.dataset.id;
  showTrace(id && id !== state.selected ? id : null);
});

function validate() {
  const {issues} = circuit;
  const status = byId('validation');
  if (!state.nodes.length) {
    status.textContent = '尚未验证';
    status.style.color = '';
    byId('messages').innerHTML = '<li>添加组件或选择预设，开始设计电路。</li>';
    byId('status').textContent = '准备就绪';
    return;
  }
  status.textContent = issues.length ? issues.length + ' 个问题' : '电路结构完整';
  status.style.color = issues.length ? '#fb8c8c' : '#62e6d5';
  byId('messages').replaceChildren(...(issues.length ? issues : ['端口连接完整，未发现组合逻辑环路。']).map(text => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
  byId('status').textContent = issues.length ? '请检查连线 · ' + issues.length + ' 个问题' : '实时仿真';
}

function importExpression(text){const token=/\s*(?:([A-Za-z_][A-Za-z0-9_]*)|([!~&|^()]))/g;let t=[],m,last=0;while((m=token.exec(text))){if(m.index!==last)throw Error('表达式包含无法识别的字符');t.push(m[1]||m[2]);last=token.lastIndex}if(last!==text.length)throw Error('表达式包含无法识别的字符');let i=0;function pk(){return t[i]}function take(x){if(x&&pk()!==x)throw Error('缺少 '+x);return t[i++]}function Or(){let x=Xor();while(pk()==='|'){take();x=['OR',x,Xor()]}return x}function Xor(){let x=And();while(pk()==='^'){take();x=['XOR',x,And()]}return x}function And(){let x=Unary();while(pk()==='&'){take();x=['AND',x,Unary()]}return x}function Unary(){if(pk()==='!'||pk()==='~'){take();return['NOT',Unary()]}if(pk()==='('){take();let x=Or();take(')');return x}const x=take();if(!x||!/^[A-Za-z_]/.test(x))throw Error('需要变量');return x}const tree=Or();if(i<t.length)throw Error('多余符号 '+pk());reset();const height=x=>typeof x==='string'?0:1+Math.max(height(x[1]),x[2]?height(x[2]):0);const rootHeight=height(tree);let labels=Object.create(null),leafRow=0;function emit(x,level){if(typeof x==='string'){if(!labels[x]){const id=appendNode('INPUT',45,55+leafRow*105,x);labels[x]=id;leafRow++}return labels[x]}const a=emit(x[1],level+1),b=x[2]?emit(x[2],level+1):null;const children=[a,b].filter(Boolean).map(id=>state.nodes.find(n=>n.id===id));const y=children.reduce((sum,n)=>sum+n.y,0)/children.length;const id=appendNode(x[0],45+(rootHeight-level)*210,y);if(!b)state.wires.push({from:{id:a,kind:'out',name:'Y'},to:{id,kind:'in',name:'A'}});else state.wires.push({from:{id:a,kind:'out',name:'Y'},to:{id,kind:'in',name:'A'}},{from:{id:b,kind:'out',name:'Y'},to:{id,kind:'in',name:'B'}});return id}const source=emit(tree,0),root=state.nodes.find(n=>n.id===source),out=appendNode('OUTPUT',root.x+220,root.y);state.wires.push({from:{id:source,kind:'out',name:'Y'},to:{id:out,kind:'in',name:'A'}});render()}
function generateExpression(){const memo=new Map();function signal(id){if(memo.has(id))return memo.get(id);const n=state.nodes.find(x=>x.id===id);if(!n)throw Error('找不到节点');if(n.type==='INPUT'){memo.set(id,n.name);return n.name}const parts=defs[n.type].inputs.map(p=>{const w=state.wires.find(x=>x.to.id===id&&x.to.name===p);if(!w)throw Error(`${n.name} 的输入 ${p} 未连接`);return signal(w.from.id)});const op={NOT:'!',AND:'&',OR:'|',XOR:'^',NAND:' NAND ',NOR:' NOR '}[n.type];const text=n.type==='NOT'?`!(${parts[0]})`:`(${parts.join(` ${op} `)})`;memo.set(id,text);return text}try{const outs=state.nodes.filter(n=>n.type==='OUTPUT');if(outs.some(n=>values[n.id]==null))throw Error('部分输出未知，请查看验证信息');if(!outs.length)throw Error('没有输出端');const text=outs.map(n=>`${n.name} = ${signal(state.wires.find(w=>w.to.id===n.id)?.from.id)}`).join('\n');byId('expression').textContent=text;byId('status').textContent='已生成表达式'}catch(e){byId('expression').textContent=e.message;byId('status').textContent='表达式生成失败'}}
function save() {
  const {nodes, wires, signals} = state;
  const project = {format: 'redstone-lab.editor.v1', nodes, wires, signals};
  download('redstone-circuit.rsl.json', JSON.stringify(project, null, 2));
}

function load(data) {
  if (data?.format !== 'redstone-lab.editor.v1' || !Array.isArray(data.nodes) || !Array.isArray(data.wires))
    throw Error('不支持的工程格式');
  const ids = new Set();
  const signals = Object.create(null);
  let next = 1;
  for (const n of data.nodes) {
    if (typeof n?.id !== 'string' || !n.id || n.id.includes(':') || ids.has(n.id) ||
        !palette.includes(n.type) || !Number.isFinite(n.x) || !Number.isFinite(n.y))
      throw Error('工程包含无效或重复的模块');
    ids.add(n.id);
    n.name = String(n.name || n.id);
    if (n.type === 'INPUT') signals[n.id] = Number(data.signals?.[n.id] === 1);
    const num = Number(n.id.slice(1));
    if (Number.isSafeInteger(num) && num < Number.MAX_SAFE_INTEGER) next = Math.max(next, num + 1);
  }
  if (data.wires.some(w => !w?.from || !w?.to || typeof w.from.id !== 'string' ||
      typeof w.to.id !== 'string' || typeof w.from.name !== 'string' || typeof w.to.name !== 'string'))
    throw Error('工程包含无效的连线');
  reset();
  Object.assign(state, {nodes: data.nodes, wires: data.wires, next, signals});
  render();
}
function reset() {
  record();
  Object.assign(state, {nodes: [], wires: [], next: 1, signals: Object.create(null), selected: null, activePort: null});
  canvasEl.scrollTo(0, 0);
}
function preset(name){reset();const ids={};const add=(type,x,y,label)=>{return ids[label]=appendNode(type,x,y,label)};const wire=(from,fp,to,tp)=>state.wires.push({from:{id:ids[from],kind:'out',name:fp},to:{id:ids[to],kind:'in',name:tp}});if(name==='half'){add('INPUT',35,110,'A');add('INPUT',35,250,'B');add('XOR',260,110,'XOR');add('AND',260,250,'AND');add('OUTPUT',510,110,'S');add('OUTPUT',510,250,'C');wire('A','Y','XOR','A');wire('B','Y','XOR','B');wire('A','Y','AND','A');wire('B','Y','AND','B');wire('XOR','Y','S','A');wire('AND','Y','C','A')}else if(name==='full'){add('INPUT',25,65,'A');add('INPUT',25,170,'B');add('INPUT',25,275,'Cin');add('XOR',220,65,'XOR1');add('XOR',445,65,'XOR2');add('AND',220,210,'AND1');add('AND',445,220,'AND2');add('OR',650,210,'OR');add('OUTPUT',850,65,'S');add('OUTPUT',850,210,'Cout');wire('A','Y','XOR1','A');wire('B','Y','XOR1','B');wire('A','Y','AND1','A');wire('B','Y','AND1','B');wire('XOR1','Y','XOR2','A');wire('Cin','Y','XOR2','B');wire('XOR1','Y','AND2','A');wire('Cin','Y','AND2','B');wire('XOR2','Y','S','A');wire('AND1','Y','OR','A');wire('AND2','Y','OR','B');wire('OR','Y','Cout','A')}else{add('INPUT',25,15,'Cin');for(let i=0;i<4;i++){const y=115+i*220;add('INPUT',25,y,`A${i}`);add('INPUT',25,y+100,`B${i}`);add('XOR',220,y,`XOR${i}`);add('XOR',420,y,`SUM${i}`);add('AND',220,y+110,`AND${i}a`);add('AND',420,y+110,`AND${i}b`);add('OR',620,y+110,`OR${i}`);add('OUTPUT',830,y,`S${i}`);wire(`A${i}`,'Y',`XOR${i}`,'A');wire(`B${i}`,'Y',`XOR${i}`,'B');wire(`A${i}`,'Y',`AND${i}a`,'A');wire(`B${i}`,'Y',`AND${i}a`,'B');wire(`XOR${i}`,'Y',`SUM${i}`,'A');wire(`XOR${i}`,'Y',`AND${i}b`,'A');wire(`AND${i}a`,'Y',`OR${i}`,'A');wire(`SUM${i}`,'Y',`S${i}`,'A');const carryIn=i===0?'Cin':`OR${i-1}`;wire(carryIn,'Y',`SUM${i}`,'B');wire(carryIn,'Y',`AND${i}b`,'B');wire(`AND${i}b`,'Y',`OR${i}`,'B')}add('OUTPUT',830,885,'Cout');wire('OR3','Y','Cout','A')}render()}
for(const type of palette){const b=document.createElement('button');b.textContent=type;b.onclick=()=>addNode(type);byId('palette').append(b)}

document.querySelectorAll('.preset').forEach(button => {
  button.onclick = () => preset(button.dataset.preset);
});
byId('verifyBtn').onclick = () => {
  validate();
  byId('validation').scrollIntoView({block: 'nearest'});
};
byId('expressionBtn').onclick = generateExpression;
byId('importExpression').onclick = () => {
  try {
    importExpression(byId('expressionInput').value);
    byId('status').textContent = '表达式已生成电路';
  } catch (error) {
    byId('status').textContent = error.message;
  }
};
byId('saveBtn').onclick = save;
byId('newBtn').onclick = () => { reset(); render(); };
byId('loadBtn').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  try { load(JSON.parse(await file.text())); }
  catch (error) { alert(error.message); }
  finally { e.target.value = ''; }
};
document.addEventListener('keydown', e => {
  if (drawerBackdrop.classList.contains('open') || e.target.closest('input,textarea,select,[contenteditable]')) return;
  if (e.key === 'Escape') {
    if (state.activePort || wireDrag) cancelPort();
    else showTrace(null);
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    redo();
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected) {
    e.preventDefault();
    record();
    const id = state.selected;
    state.nodes = state.nodes.filter(n => n.id !== id);
    state.wires = state.wires.filter(w => w.from.id !== id && w.to.id !== id);
    delete state.signals[id];
    state.selected = null;
    render();
  }
});

let drag = null;
let movedNode = false;
nodesEl.addEventListener('pointerdown', e => {
  movedNode = false;
  const head = e.target.closest('.node-head');
  if (!head || e.button !== 0) return;
  const el = head.closest('.node'), n = state.nodes.find(x => x.id === el.dataset.id);
  drag = {el, n, start: pointFromEvent(e), x: n.x, y: n.y};
  el.setPointerCapture(e.pointerId);
  e.preventDefault();
});
nodesEl.addEventListener('pointermove', e => {
  if (!drag) return;
  const p = pointFromEvent(e);
  const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
  if (!movedNode && Math.hypot(dx, dy) < 3) return;
  movedNode = true;
  drag.n.x = Math.max(0, drag.x + dx);
  drag.n.y = Math.max(0, drag.y + dy);
  drag.el.style.left = drag.n.x + 'px';
  drag.el.style.top = drag.n.y + 'px';
  drawWires();
});
nodesEl.addEventListener('pointerup', () => { drag = null; });
nodesEl.addEventListener('pointercancel', () => { drag = null; });
let wireDrag=null;
function pointFromEvent(e){const r=canvasEl.getBoundingClientRect();return{x:e.clientX-r.left-view.x,y:e.clientY-r.top-view.y}}
function drawPreview(e){if(!wireDrag)return;const a=getPort(wireDrag.id,'out',wireDrag.name),b=pointFromEvent(e);if(!a)return;const mid=(a.x+b.x)/2;const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d',`M ${a.x} ${a.y} C ${mid} ${a.y}, ${mid} ${b.y}, ${b.x} ${b.y}`);path.setAttribute('class','wire preview');wiresEl.append(path)}
function clearWirePreview(){wiresEl.querySelectorAll('.preview').forEach(x=>x.remove())}

function cancelPort() {
  state.activePort = null;
  wireDrag = null;
  clearWirePreview();
  nodesEl.querySelectorAll('.port.active').forEach(p => p.classList.remove('active'));
}
function portInfo(button) {
  const [id, kind, name] = button.dataset.port.split(':');
  return {id, kind, name};
}
nodesEl.addEventListener('pointerdown', e => {
  const button = e.target.closest('.port.output');
  if (!button || e.button !== 0) return;
  wireDrag = {...portInfo(button), pointerId: e.pointerId, button};
  button.setPointerCapture(e.pointerId);
  button.classList.add('active');
  e.preventDefault();
});
nodesEl.addEventListener('pointermove', e => {
  if (wireDrag?.pointerId !== e.pointerId) return;
  clearWirePreview();
  drawPreview(e);
});
nodesEl.addEventListener('pointerup', e => {
  if (wireDrag?.pointerId !== e.pointerId) return;
  const {button} = wireDrag;
  const target = document.elementFromPoint(e.clientX, e.clientY);
  wireDrag = null;
  clearWirePreview();
  if (target === button) return;
  cancelPort();
  if (target?.matches('.port.input')) connect(portInfo(button), portInfo(target));
});
nodesEl.addEventListener('pointercancel', cancelPort);
nodesEl.addEventListener('click', e => {
  if (!e.target.matches('.port')) return;
  const port = portInfo(e.target);
  if (port.kind === 'in') {
    if (state.activePort) connect(state.activePort, port);
    return;
  }
  // Pointer capture can dispatch click on the origin after an abandoned drag.
  if (e.detail && document.elementFromPoint(e.clientX, e.clientY) !== e.target) return;
  const same = state.activePort?.id === port.id;
  cancelPort();
  if (!same) {
    state.activePort = port;
    e.target.classList.add('active');
  }
});
render();


function autoLayout(){if(!state.nodes.length)return;record();const level=Object.create(null);const inputs=state.nodes.filter(n=>n.type==='INPUT');inputs.forEach(n=>level[n.id]=0);for(let pass=0;pass<state.nodes.length+1;pass++)for(const n of state.nodes){if(level[n.id]!==undefined)continue;const incoming=state.wires.filter(w=>w.to.id===n.id).map(w=>level[w.from.id]).filter(x=>x!==undefined);if(incoming.length)level[n.id]=Math.max(...incoming)+1}state.nodes.forEach(n=>{if(level[n.id]===undefined)level[n.id]=0});const groups={};state.nodes.forEach(n=>(groups[level[n.id]]??=[]).push(n));Object.entries(groups).forEach(([l,group])=>{group.sort((a,b)=>a.y-b.y);const gap=Math.max(100,Math.min(150,1050/(group.length+1)));group.forEach((n,i)=>{n.x=45+Number(l)*205;n.y=35+(i+1)*gap})});render();byId('status').textContent='画布已按信号流向整理'}
function centerCanvas(){const xs=state.nodes.map(n=>n.x),ys=state.nodes.map(n=>n.y);if(!xs.length)return;const cx=(Math.min(...xs)+Math.max(...xs)+148)/2,cy=(Math.min(...ys)+Math.max(...ys)+90)/2;view.x=canvasEl.clientWidth/2-cx;view.y=canvasEl.clientHeight/2-cy;applyView();byId('status').textContent='已定位到电路主体'}
const drawerBackdrop=byId('drawerBackdrop');
function closeDrawers(){document.querySelectorAll('.drawer.open').forEach(x=>x.classList.remove('open'));drawerBackdrop.classList.remove('open')}
function openDrawer(id){closeDrawers();byId(id).classList.add('open');drawerBackdrop.classList.add('open')}
const nodeMenu=byId('nodeMenu');
canvasEl.addEventListener('contextmenu',e=>{if(e.target.closest('.node,.port'))return;e.preventDefault();const p=pointFromEvent(e);nodeMenu.replaceChildren(...palette.map(type=>{const b=document.createElement('button');b.textContent=type;b.dataset.type=type;return b}));const r=canvasEl.getBoundingClientRect();nodeMenu.style.left=Math.min(e.clientX-r.left+canvasEl.scrollLeft,canvasEl.scrollWidth-170)+'px';nodeMenu.style.top=Math.min(e.clientY-r.top+canvasEl.scrollTop,canvasEl.scrollHeight-120)+'px';nodeMenu.hidden=false;nodeMenu.dataset.x=Math.max(0,p.x);nodeMenu.dataset.y=Math.max(0,p.y)});
nodeMenu.addEventListener('click',e=>{const type=e.target.dataset.type;if(!type)return;record();appendNode(type,Number(nodeMenu.dataset.x),Number(nodeMenu.dataset.y));nodeMenu.hidden=true;render()});
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#nodeMenu'))nodeMenu.hidden=true});
byId('layoutBtn').onclick=autoLayout;byId('centerBtn').onclick=centerCanvas;byId('apiBtn').onclick=()=>openDrawer('apiDrawer');byId('aiBtn').onclick=()=>{const mount=byId('aiMount');if(!mount.contains(byId('aiOutput'))){mount.append(document.querySelector('.ai-row'),byId('aiOutput'),document.querySelector('.chat-row'))}openDrawer('aiDrawer')};drawerBackdrop.onclick=closeDrawers;document.querySelectorAll('[data-close]').forEach(b=>b.onclick=closeDrawers);document.addEventListener('keydown',e=>{if(e.key==='Escape')closeDrawers()});
const apiDefaults={url:'https://api.openai.com/v1/chat/completions',model:'gpt-4o-mini',key:''};
function readApi(){try{const raw={...apiDefaults,...JSON.parse(localStorage.getItem('redstoneLab.api')||'{}')};if(!/^https?:\/\//i.test(raw.url)&&/^https?:\/\//i.test(raw.model)){const swap=raw.url;raw.url=raw.model;raw.model=swap}if(!/^https?:\/\//i.test(raw.url))raw.url=apiDefaults.url;if(!raw.model)raw.model=apiDefaults.model;return raw}catch{return {...apiDefaults}}}
function hydrateApi(){const c=readApi();byId('apiUrl').value=c.url;byId('apiModel').value=c.model;byId('apiKey').value=c.key;}
function saveApi(){const c={url:byId('apiUrl').value.trim(),model:byId('apiModel').value.trim(),key:byId('apiKey').value.trim()};localStorage.setItem('redstoneLab.api',JSON.stringify(c));byId('apiStatus').textContent='配置已保存在当前浏览器';byId('aiStatus').textContent=c.key?'API 已配置':'请填写 API Key'}
byId('apiSave').onclick=saveApi;
byId('apiTest').onclick=async()=>{saveApi();const c=readApi(),out=byId('apiStatus');if(!c.url||!c.key){out.textContent='请先填写接口 URL 和 API Key';out.style.color='#f6c85f';return}out.textContent='正在测试连接…';try{const r=await fetch(c.url,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+c.key},body:JSON.stringify({model:c.model,messages:[{role:'user',content:'Reply with OK.'}],max_tokens:5})});if(!r.ok)throw Error('HTTP '+r.status);out.textContent='连接成功，接口返回正常';out.style.color='#72d9bf'}catch(e){out.textContent='连接失败 · '+e.message;out.style.color='#fb8c8c'}};
function circuitManifest(){return {format:'redstone-lab.minecraft.bridge.v1',generatedAt:new Date().toISOString(),world:{coordinateSystem:'canvas-pixels',unit:'1 block = 1 grid cell'},nodes:state.nodes.map(n=>({id:n.id,type:n.type,name:n.name,x:n.x,y:n.y,signal:state.signals[n.id]||0})),wires:state.wires.map(w=>({from:w.from,to:w.to}))}}
function download(name, data, type = 'application/json') {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([data], {type}));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
let existingWorld = false, mcModel = null;
const mcMode = byId('mcMode');
if (mcMode) mcMode.onchange = () => {
  const physical = mcMode.value === 'physical';
  byId('mcDownload').textContent = physical ? (existingWorld ? '下载物理红石数据包' : '下载物理红石存档') : (existingWorld ? '下载数据包 ZIP' : '下载存档 ZIP');
  mcFeedback(physical ? '物理模式会拒绝尚未实现的拓扑，不会偷偷改用数据包模拟。' : '数据包模式会用记分板驱动面板。');
  if (typeof showMinecraft === 'function' && byId('mcDrawer').classList.contains('open')) showMinecraft(existingWorld);
};
function builtInModel(type,value){const el=document.createElement('div');el.className='mc-fallback-model';el.textContent=type==='INPUT'?(value?'▣':'□'):(value?'●':'○');el.title=type==='INPUT'?'原版拉杆预览':'原版红石灯预览';return el}
function renderPhysicalPreview(plan) {
  const box = byId('mcPhysicalPreview');
  if (!box) return;
  box.hidden = mcMode?.value !== 'physical';
  if (box.hidden) return;
  try {
    const result = PhysicalRedstone.compile(plan);
    const blocks = result.blocks;
    const minX = Math.min(...blocks.map(b => b.x)), minZ = Math.min(...blocks.map(b => b.z));
    const maxX = Math.max(...blocks.map(b => b.x)), maxZ = Math.max(...blocks.map(b => b.z));
    const scale = 24;
    const stage = document.createElement('div');
    stage.className = 'voxel-stage';
    stage.style.width = Math.max(420, (maxX - minX + 2) * scale) + 'px';
    stage.style.height = Math.max(180, (maxZ - minZ + 2) * scale) + 'px';
    for (const block of blocks) {
      const el = document.createElement('div');
      el.className = 'voxel ' + block.id.split(':').at(-1);
      el.title = block.id + ' · (' + block.x + ', ' + block.y + ', ' + block.z + ')';
      el.style.left = ((block.x - minX) * scale + 12) + 'px';
      el.style.top = ((block.z - minZ) * scale + 16 - block.y * 7) + 'px';
      el.style.zIndex = 100 + block.y * 10 - block.z;
      stage.append(el);
    }
    box.replaceChildren();
    const head = document.createElement('div');
    head.className = 'preview-head';
    head.innerHTML = '<b>物理方块预览</b><span>' + result.mode + ' · ' + blocks.length + ' 个方块</span>';
    box.append(head, stage);
    const note = document.createElement('div');
    note.className = 'preview-note';
    note.textContent = '预览直接读取导出方块清单。红色是红石线，橙色是火把，金色是红石灯，灰色是支撑方块。';
    box.append(note);
  } catch (error) {
    box.replaceChildren();
    const note = document.createElement('div');
    note.className = 'preview-note';
    note.textContent = '当前电路暂时没有可用的物理布局 · ' + error.message;
    box.append(note);
  }
}
function mcFeedback(message, warning = false) {
  const feedback = byId('mcFeedback');
  feedback.textContent = message;
  feedback.classList.toggle('warning', warning);
}

function showMinecraft(existing) {
  existingWorld = existing;
  byId('mcNew').setAttribute('aria-pressed', String(!existing));
  byId('mcExisting').setAttribute('aria-pressed', String(existing));
  byId('mcWorldInfo').hidden = existing;
  byId('mcPackInfo').hidden = !existing;
  const physicalMode = mcMode?.value === 'physical';
  byId('mcDownload').textContent = physicalMode ? (existing ? '下载物理红石数据包' : '下载物理红石存档') : (existing ? '下载数据包 ZIP' : '下载存档 ZIP');
  mcFeedback('');
  try {
    const {namespace, radius, pins, steps} = Minecraft.layout(circuit, state.signals);
    byId('mcSize').textContent = (radius * 2 + 1) + ' × 3 × 3 格';
    byId('mcInputCount').textContent = circuit.inputs.length + ' 个拉杆 · 点击切换';
    byId('mcOutputCount').textContent = circuit.outputs.length + ' 盏红石灯';
    byId('mcPins').replaceChildren(...pins.map(({id, label, value, type}, index) => {
      const pin = document.createElement('div');
      pin.className = type === 'INPUT' ? 'mc-input' : 'mc-output';
      pin.dataset.value = value;
      const control = document.createElement(type === 'INPUT' ? 'button' : 'span');
      if (type === 'INPUT') {
        control.setAttribute('aria-label', '切换拉杆 ' + label);
        control.setAttribute('aria-pressed', String(Boolean(value)));
        control.onclick = () => {
          toggleInput(id);
          showMinecraft(existingWorld);
          byId('mcPins').children[index].firstChild.focus({preventScroll: true});
          if (existingWorld) mcFeedback('初始电平已更改，数据包编号和命令已更新。请重新下载。');
        };
      }
      const caption = document.createElement('span');
      caption.textContent = label;
      control.append(caption);
      control.append(mcModel ? mcModel(type, value) : builtInModel(type, value));
      control.append(String(value));
      pin.append(control);
      return pin;
    }));
    const prefix = '/function ' + namespace + ':';
    byId('mcPreviewCode').textContent = prefix + 'preview';
    byId('mcPlaceCode').textContent = prefix + 'place';
    byId('mcUndoCode').textContent = prefix + 'undo';
    byId('mcDownload').disabled = byId('mcCommands').hidden = byId('mcPreview').hidden = false;
    renderPhysicalPreview({namespace, radius, pins, steps});
  } catch (error) {
    if (byId('mcPhysicalPreview')) byId('mcPhysicalPreview').hidden = true;
    byId('mcDownload').disabled = byId('mcCommands').hidden = byId('mcPreview').hidden = true;
    mcFeedback(state.nodes.length ? error.message : '先选择一个电路预设，或在工作台连接输入和输出。', true);
  }
}

byId('mcBtn').onclick = () => {
  showMinecraft(existingWorld);
  openDrawer('mcDrawer');
  byId('mcDrawer').scrollTop = 0;
};
byId('mcNew').onclick = () => showMinecraft(false);
byId('mcExisting').onclick = () => showMinecraft(true);
byId('mcChooseJar').onclick = () => byId('mcJar').click();
byId('mcJar').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  const status = byId('mcModelStatus'), button = byId('mcChooseJar');
  event.target.value = '';
  button.disabled = true;
  status.textContent = '正在读取方块模型…';
  try {
    mcModel = await MinecraftModels.load(file);
    button.textContent = '更换 JAR';
    status.removeAttribute('title');
    status.textContent = '原版模型 · 仅本次打开有效';
    showMinecraft(existingWorld);
  } catch (error) {
    status.textContent = mcModel ? '更换失败，已保留上次的模型。' : '读取失败，请选择 1.20.1 客户端 JAR。';
    status.title = error.message;
  } finally {
    button.disabled = false;
  }
};
byId('mcCommands').addEventListener('click', async event => {
  const id = event.target.dataset.copy;
  if (!id) return;
  const code = byId(id);
  try {
    await navigator.clipboard.writeText(code.textContent);
    mcFeedback('已复制 ' + code.textContent);
  } catch {
    const range = document.createRange();
    range.selectNodeContents(code);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    mcFeedback('命令已选中，请手动复制。', true);
  }
});
byId('mcDownload').onclick = async () => {
  const button = byId('mcDownload');
  const fallback = byId('mcFallback');
  fallback.hidden = true;
  button.disabled = true;
  try {
    const plan = Minecraft.layout(circuit, state.signals);
    const mode = mcMode?.value || 'datapack';
    const files = Minecraft.pack(plan, !existingWorld, {mode});
    if (existingWorld) {
      download(plan.namespace + '.zip', MinecraftArchive.zip(files), 'application/zip');
      mcFeedback(mode === 'physical' ? '已生成包含真实红石方块的物理结构数据包。它不依赖记分板计算。' : '已生成数据包。请保留 ZIP 文件名，命令与文件名中的编号对应。');
    } else {
      const name = byId('mcName').value.trim();
      const folder = 'Redstone_Lab_' + Date.now().toString(36);
      const bytes = await MinecraftArchive.world(files, {name, folder, spawnX: 0, spawnZ: 0});
      download(folder + '.zip', bytes, 'application/zip');
      mcFeedback(mode === 'physical' ? '已生成包含真实红石方块的物理红石存档。请解压到 saves，避免合并同名文件夹。' : '已生成存档。请解压到 saves，避免合并同名文件夹。');
    }
  } catch (error) {
    mcFeedback(error.message, true);
    if ((mcMode?.value || 'datapack') === 'physical') {
      fallback.hidden = false;
      fallback.textContent = '改用数据包逻辑导出此复杂电路';
      fallback.onclick = () => {
        mcMode.value = 'datapack';
        showMinecraft(existingWorld);
        byId('mcDownload').click();
      };
    }
  } finally {
    button.disabled = false;
  }
};

function hydrateMc(){try{const c=JSON.parse(localStorage.getItem('redstoneLab.minecraft')||'{}');byId('mcUrl').value=c.url||'';byId('mcToken').value=c.token||''}catch{}}
function saveMc(){const c={url:byId('mcUrl').value.trim(),token:byId('mcToken').value.trim()};localStorage.setItem('redstoneLab.minecraft',JSON.stringify(c));return c}
byId('exportMcBtn').onclick=()=>{saveMc();download('redstone-circuit.minecraft.json',JSON.stringify(circuitManifest(),null,2));byId('mcStatus').textContent='已导出 Minecraft 桥接工程';byId('status').textContent='已生成 Minecraft 工程'};
byId('copyMcBtn').onclick=async()=>{try{await navigator.clipboard.writeText(JSON.stringify(circuitManifest(),null,2));byId('mcStatus').textContent='桥接 JSON 已复制'}catch{byId('mcStatus').textContent='复制失败，请使用导出文件'}};
byId('sendMcBtn').onclick=async()=>{const c=saveMc(),out=byId('mcStatus');if(!c.url){out.textContent='请先填写桥接 URL';out.style.color='#f6c85f';return}out.textContent='正在发送…';try{const h={'Content-Type':'application/json'};if(c.token)h.Authorization='Bearer '+c.token;const r=await fetch(c.url.replace(/\/$/,'')+'/api/circuit/import',{method:'POST',headers:h,body:JSON.stringify(circuitManifest())});if(!r.ok)throw Error('HTTP '+r.status);out.textContent='发送成功，桥接服务已接收工程';out.style.color='#72d9bf'}catch(e){out.textContent='发送失败 · '+e.message+'。可先使用导出文件';out.style.color='#fb8c8c'}};
function escapeHtml(text){return text.replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))}
function renderAiMarkdown(text){let s=escapeHtml(String(text||'')).replace(/\\\[/g,'').replace(/\\\]/g,'').replace(/\\\(/g,'').replace(/\\\)/g,'').replace(/\\oplus/g,'⊕').replace(/\\land/g,'∧').replace(/\\lor/g,'∨').replace(/\\neg/g,'¬');const lines=s.split(/\r?\n/),html=[];let list=false;for(const raw of lines){const line=raw.trim();if(!line){if(list){html.push('</ul>');list=false}continue}if(/^[-*]\s+/.test(line)){if(!list){html.push('<ul>');list=true}html.push('<li>'+line.replace(/^[-*]\s+/,'').replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>')+'</li>');continue}if(list){html.push('</ul>');list=false}let x=line.replace(/^###\s+(.+)/,'<h4>$1</h4>').replace(/^##\s+(.+)/,'<h3>$1</h3>').replace(/^#\s+(.+)/,'<h3>$1</h3>').replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/`([^`]+)`/g,'<code>$1</code>');html.push(/^<h[34]>/.test(x)?x:'<p>'+x+'</p>')}if(list)html.push('</ul>');return html.join('')}
function extractAiText(data){const preferred=['output_text','text','content','reasoning_content','reasoning'];function walk(v,depth=0){if(depth>7||v==null)return '';if(typeof v==='string'&&v.trim())return v;if(Array.isArray(v)){for(const x of v){const t=walk(x,depth+1);if(t)return t}return ''}if(typeof v!=='object')return '';for(const k of preferred){if(k in v){const t=walk(v[k],depth+1);if(t)return t}}for(const k of ['message','choices','output','data','response','result']){if(k in v){const t=walk(v[k],depth+1);if(t)return t}}return ''}return walk(data)}
function responseShape(data){if(!data||typeof data!=='object')return '非 JSON 响应';return Object.keys(data).join(', ')||'空对象'}
const chatHistory=[];
function renderChat(){const box=byId('aiOutput');if(!chatHistory.length){box.innerHTML='<div class="chat-empty">还没有对话。可以直接提问当前电路。</div>';return}box.innerHTML=chatHistory.map(m=>`<div class="chat-message ${m.role}"><span class="chat-role">${m.role==='user'?'你':'AI'}</span><div>${m.role==='assistant'?renderAiMarkdown(m.text):escapeHtml(m.text)}</div></div>`).join('');box.scrollTop=box.scrollHeight}
byId('askBtn').onclick=async()=>{
  const c=readApi(),st=byId('aiStatus');
  if(!c.key){st.textContent='请先打开 API 设置并保存 Key';openDrawer('apiDrawer');return}
  const input=byId('chatInput');
  const question=input?.value.trim()||'请用极简中文概括当前电路，并指出一个最值得检查的地方。';
  if(input)input.value='';
  chatHistory.push({role:'user',text:question});renderChat();st.textContent='正在询问…';
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),45000);
  try{
    const expressionText=byId('expression').textContent;
    const summary=JSON.stringify({
      nodes:state.nodes.map(n=>({id:n.id,type:n.type,name:n.name,x:n.x,y:n.y,inputs:defs[n.type].inputs,outputs:defs[n.type].outputs})),
      wires:state.wires.map(w=>({from:w.from,to:w.to})),
      expression:expressionText==='尚未生成表达式'?'未生成，请根据 nodes 和 wires 判断':expressionText
    });
    const prior=chatHistory.slice(-7,-1).map(m=>(m.role==='user'?'用户':'助手')+'：'+m.text).join('\n');
    const prompt='用户问题：'+question+(prior?'\n之前对话：\n'+prior:'')+'\n请严格根据下面的 nodes 和 wires 回答。不要逐个复述节点、编号、坐标或每条连线。除非用户要求，否则总长度不超过 220 个中文字符。不要输出 JSON 或 LaTeX。电路数据如下：'+summary;
    const isResponses=/\/responses(?:\?|$)/i.test(c.url);
    const payload=isResponses?{model:c.model,input:[{role:'user',content:[{type:'input_text',text:'你是数字电路辅导员。用极简中文回答，不要逐节点展开。'+prompt}]}],max_output_tokens:420}:{model:c.model,messages:[{role:'system',content:'你是数字电路辅导员。用极简中文回答，不要逐节点展开。'},{role:'user',content:prompt}],temperature:.1,max_tokens:420,stream:false};
    const r=await fetch(c.url,{method:'POST',signal:controller.signal,headers:{'Content-Type':'application/json','Authorization':'Bearer '+c.key},body:JSON.stringify(payload)});
    const body=await r.text();let d;try{d=JSON.parse(body)}catch{d={raw:body}}
    if(!r.ok)throw Error('HTTP '+r.status+' · '+(d.error?.message||d.message||body.slice(0,240)));
    const answer=extractAiText(d)||d.raw;
    if(!answer)throw Error('接口返回成功，但没有找到文本内容。响应字段：'+responseShape(d)+'。请检查模型是否返回了 choices、output_text 或 content');
    const shortAnswer=String(answer).slice(0,900);chatHistory.push({role:'assistant',text:shortAnswer+(String(answer).length>900?'\n（内容已压缩）':'')});renderChat();st.textContent='解释完成';
  }catch(e){chatHistory.push({role:'assistant',text:e.name==='AbortError'?'请求超时，请检查接口地址或模型响应速度':e.message});renderChat();st.textContent='调用失败'}finally{clearTimeout(timer)}
}
byId('chatSend').onclick=()=>{const input=byId('chatInput');if(!input.value.trim())return;byId('askBtn').click()};byId('chatClear').onclick=()=>{chatHistory.length=0;renderChat();byId('aiStatus').textContent='对话已清空'};byId('chatInput').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();byId('chatSend').click()}});
hydrateApi();
hydrateMc();

// Middle-button panning uses an unbounded viewport offset rather than scroll limits.
let pan = null;
canvasEl.addEventListener('pointerdown', e => {
  if (e.button !== 1 || e.target.closest('.node')) return;
  pan = {pointerId:e.pointerId,x:e.clientX,y:e.clientY,vx:view.x,vy:view.y};
  canvasEl.setPointerCapture(e.pointerId);canvasEl.classList.add('panning');e.preventDefault();
});
canvasEl.addEventListener('pointermove', e => {
  if (pan?.pointerId !== e.pointerId) return;
  view.x=pan.vx+e.clientX-pan.x;view.y=pan.vy+e.clientY-pan.y;applyView();
});
canvasEl.addEventListener('lostpointercapture', e => {if(pan?.pointerId!==e.pointerId)return;pan=null;canvasEl.classList.remove('panning')});
canvasEl.addEventListener('auxclick', e => {if(e.button===1)e.preventDefault()});
applyView();
