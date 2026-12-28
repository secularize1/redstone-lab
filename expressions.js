// Build an isolated graph so a syntax error cannot modify the live project.
function synthesize(text) {
  if (text.length > 16000) throw Error('表达式过长，请限制在 16000 字符内');
  const nodes = [], wires = [], results = [], columns = [];
  const cache = new Map(), names = new Set();
  let reused = 0;
  function emit(type, args, name) {
    // Only commutative gates can exchange their two operands.
    const ids = args.map(n => n.id);
    if (['AND','OR','XOR'].includes(type)) ids.sort();
    const key = JSON.stringify([type, name, ids]);
    if (cache.has(key)) {
      if (args.length) reused++;
      return cache.get(key);
    }
    if (nodes.length >= 512) throw Error('电路超过 512 个模块');
    const id = 'n' + (nodes.length + 1);
    const x = Math.max(30, ...args.map(n => n.x + 205));
    const column = columns[x] ??= [];
    const y = Math.max((column.at(-1)?.y ?? -80) + 115,
      args.reduce((sum,n) => sum+n.y, 0) / (args.length || 1));
    const node = {id, type, name: name || type + id.slice(1), x, y};
    column.push(node);
    nodes.push(node);
    cache.set(key, node);
    args.forEach((source,i) => wires.push({
      from: {id:source.id, kind:'out', name:'Y'},
      to: {id, kind:'in', name:['A','B','S'][i]}
    }));
    return node;
  }

  const identifier = /^[a-z_]\w*$/i;
  const operators = {'|':'OR', '^':'XOR', '&':'AND'};
  const lines = text.split(/\r?\n/);
  const named = text.includes('=') || lines.filter(s => s.trim()).length > 1;
  lines.forEach((line,index) => {
    if (!line.trim()) return;
    const tokens = line.match(/[a-z_]\w*|\S/gi);
    let pos = 0;
    const peek = () => tokens[pos];
    const fail = reason => { throw Error('第 ' + (index+1) + ' 行 · ' + reason); };
    function expect(symbol) {
      if (peek() !== symbol) fail('需要 ' + symbol);
      pos++;
    }
    function parse(level = 0) {
      if (level === 4) {
        const token = tokens[pos++];
        if (token === '!' || token === '~') return emit('NOT',[parse(4)]);
        if (token === '(') {
          const inner = parse();
          expect(')');
          return inner;
        }
        if (!token || !identifier.test(token)) fail('需要变量或括号表达式');
        return emit('INPUT', [], token);
      }
      let left = parse(level+1);
      if (!level && peek() === '?') {
        pos++;
        const yes = parse();
        expect(':');
        return emit('MUX2',[parse(),yes,left]);
      }
      while (level && peek() === '|^&'[level-1]) {
        const op = tokens[pos++];
        left = emit(operators[op],[left,parse(level+1)]);
      }
      return left;
    }
    const label = named ? tokens[pos++] : 'Y';
    if (!identifier.test(label)) fail('输出名须以字母或下划线开头');
    if (named) expect('=');
    if (names.has(label)) fail('重复输出 ' + label);
    names.add(label);
    results.push([label,parse()]);
    if (peek()) fail('多余符号 ' + peek());
  });
  if (!results.length) throw Error('请输入表达式');
  for (const [label,source] of results) emit('OUTPUT',[source],label);
  return {nodes,wires,next:nodes.length+1,reused};
}
if (typeof module !== 'undefined') module.exports = {synthesize};
