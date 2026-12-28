// A chip is a view of ordinary editor nodes. No extra simulation primitives.
const AdderBus = (() => {
// Keep each bit's eight editable nodes together. The vertical gap between
// banks carries the return bus from the right bank to the next row.
function arrangeAdder(width, nodes, offset) {
  const byName = new Map(nodes.map(n=>[n.name.replace(/^U\d+_/, ""),n]));
  const span = Math.ceil(width/(width>8 ? 4 : width>4 ? 2 : 1));
  const place = (name,x,y) => {
    if (byName.has(name)) Object.assign(byName.get(name),{x:x+offset,y});
  };
  place('Cin',25,10);
  for (let i=0; i<width; i++) {
    const bank = Math.floor(i/span);
    const x = bank%2 * 1080;
    const y = 136 + Math.floor(bank/2)*(span*254+80) + (i%span)*254;
    place('A'+i,x+25,y);
    place('B'+i,x+25,y+110);
    place('XOR'+i,x+220,y);
    place('AND'+i+'a',x+220,y+110);
    place('SUM'+i,x+420,y);
    place('AND'+i+'b',x+420,y+110);
    place('OR'+i,x+620,y+110);
    place('S'+i,x+830,y);
    if (i===width-1) place('Cout',x+830,y+110);
  }
}

function prefix(index) { return index ? 'U'+(index+1)+'_' : ''; }

function generate(chip,add,wire) {
  const {width} = chip;
  if (!chip.Cin) add('INPUT','Cin');
  for (let i=0; i<width; i++) {
    const a = 'A'+i, b = 'B'+i, xor = 'XOR'+i, sum = 'SUM'+i;
    const first = 'AND'+i+'a', second = 'AND'+i+'b', carry = 'OR'+i;
    const prev = i ? 'OR'+(i-1) : 'Cin';
    for (const [type,label] of [['INPUT',a],['INPUT',b],['XOR',xor],['XOR',sum],
      ['AND',first],['AND',second],['OR',carry],['OUTPUT','S'+i]]) {
      if (type !== 'INPUT' || !chip[label[0]]) add(type,label);
    }
    for (const gate of [xor,first]) {
      wire(a,'Y',gate,'A');
      wire(b,'Y',gate,'B');
    }
    for (const gate of [sum,second]) {
      wire(xor,'Y',gate,'A');
      wire(prev,'Y',gate,'B');
    }
    wire(first,'Y',carry,'A');
    wire(second,'Y',carry,'B');
    wire(sum,'Y','S'+i,'A');
  }
  add('OUTPUT','Cout');
  wire('OR'+(width-1),'Y','Cout','A');
}

// Source indices are one-based. Zero selects local switches.
function source(chips,index,label) {
  const chip = chips[index];
  if (label==='Cin' && chip.Cin) {
    const upstream = chips[chip.Cin-1];
    return prefix(chip.Cin-1)+'OR'+(upstream.width-1);
  }
  if (/^[AB]\d+$/.test(label) && chip[label[0]])
    return prefix(chip[label[0]]-1)+'SUM'+label.slice(1);
  return prefix(index)+label;
}

function build(chips, previous = {}, arrange = false) {
  const old = new Map((previous.nodes || []).map(n=>[n.name,n]));
  const nodes = [], wires = [], signals = {}, ids = new Map();
  let next = previous.next || 1;
  chips.forEach((chip,index)=>{
    const {width} = chip;
    if (![4,8,16,20].includes(width)) throw Error('不支持的位宽');
    for (const pin of ['A','B','Cin']) {
      const link = chip[pin] || 0;
      if (!Number.isInteger(link) || link<0 || link>index) throw Error('只能连接前级芯片');
      if (link && pin!=='Cin' && chips[link-1].width!==width) throw Error('总线位宽不一致');
    }
    const group = [];
    function add(type,label) {
      const name = prefix(index)+label;
      const id = old.get(name)?.id || 'n'+next++;
      const node = {id,type,name};
      group.push(node);
      ids.set(name,id);
      if (type==='INPUT') signals[id] = previous.signals?.[id] || 0;
    }
    function wire(from,fp,to,tp) {
      wires.push({
        from:{id:ids.get(source(chips,index,from)),kind:'out',name:fp},
        to:{id:ids.get(prefix(index)+to),kind:'in',name:tp}
      });
    }
    generate(chip,add,wire);
    arrangeAdder(width,group,index*2240);
    for (const n of group) {
      const prior = old.get(n.name);
      if (prior && !arrange) Object.assign(n,{x:prior.x,y:prior.y});
      nodes.push(n);
    }
  });
  return {nodes,wires,signals,next};
}

// Match the entire graph before allowing bus edits, so custom wiring is never
// silently replaced. The same check also recognizes older flat projects.
function recognize(graph) {
  const byName = new Map(graph.nodes.map(n=>[n.name,n]));
  if (!byName.has('Cout') || byName.size!==graph.nodes.length) return null;
  const links = new Map(graph.wires.map(w=>[w.to.id+':'+w.to.name,w.from]));
  if (links.size!==graph.wires.length) return null;
  const owners = new Map(graph.nodes.map(n=>[n.id,Number(/^U(\d+)_/.exec(n.name)?.[1] || 1)]));
  const chips = [];
  while (byName.has(prefix(chips.length)+'Cout')) {
    const pre = prefix(chips.length);
    let width = 0;
    while (byName.has(pre+'SUM'+width)) width++;
    const chip = {width};
    for (const pin of ['A','B','Cin']) {
      const gate = byName.get(pre+(pin==='Cin'?'SUM0':'XOR0'));
      const from = links.get(gate?.id+':'+(pin==='A'?'A':'B'));
      const owner = owners.get(from?.id);
      if (owner!==chips.length+1) chip[pin] = owner;
    }
    chips.push(chip);
  }
  let expected;
  try { expected = build(chips,graph); } catch { return null; }
  if (expected.nodes.length!==graph.nodes.length || expected.wires.length!==links.size ||
      expected.nodes.some(n=>byName.get(n.name)?.type!==n.type)) return null;
  for (const w of expected.wires) {
    const from = links.get(w.to.id+':'+w.to.name);
    if (from?.id!==w.from.id || from?.name!==w.from.name) return null;
  }
  return chips;
}

function parseWord(text,width) {
  const raw = text.trim();
  if (!/^(?:\d+|0x[\da-f]+|0b[01]+)$/i.test(raw) || Number(raw)>=2**width)
    throw Error('请输入 0 至 '+(2**width-1)+' 的整数，支持 0x 和 0b');
  return Number(raw);
}
return {build,recognize,prefix,source,parseWord};
})();
if (typeof module!=='undefined') module.exports = AdderBus;
