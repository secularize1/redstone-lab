// Vanilla Java 1.20.1. Everything is generated locally, including the tick function.
const Minecraft = (() => {
  const archive = typeof module !== 'undefined' ? require('./minecraft-archive.js') : MinecraftArchive;
  const physical = typeof module !== 'undefined' ? require('./redstone-physical.js') : PhysicalRedstone;
  const pos = (x, y, z) => [x, y, z].map(n => '~' + (n || '')).join(' ');
  const json = JSON.stringify;

  // Keep the actual circuit IDs for score evaluation. Only panel coordinates
  // change when a vector moves to its own row.
  function panelRows(pins, chips) {
    const groups = [];
    if (chips) {
      const byName = new Map(pins.map(p=>[p.label,p]));
      chips.forEach(({width},i)=>{
        const prefix = i ? 'U'+(i+1)+'_' : '';
        const pin = name => byName.get(prefix+name);
        const first = groups.length;
        for (const bus of ['A','B','S']) {
          const row = Array.from({length:width},(_,k)=>pin(bus+k)).filter(Boolean);
          if (!row.length) continue;
          if (bus==='S') row.push(pin('Cout'));
          groups.push({title:'U'+(i+1)+' · '+bus,pins:row});
        }
        if (pin('Cin')) groups[first].pins.push(pin('Cin'));
      });
    } else {
      for (const type of ['INPUT','OUTPUT']) {
        const bank = pins.filter(p=>p.type===type);
        for (let i=0;i<bank.length;i+=16)
          groups.push({title:type==='INPUT'?'输入':'输出',pins:bank.slice(i,i+16)});
      }
    }
    const placed = groups.flatMap(g=>g.pins);
    if (placed.includes(undefined) || new Set(placed).size!==pins.length || placed.length!==pins.length)
      throw Error('总线端口不完整，请检查芯片连接。');
    // Fold long banks into parallel aisles to keep the whole build near spawn.
    const stride = Math.max(...groups.map(g=>g.pins.length))*2+6;
    const banks = Math.ceil(groups.length/10);
    const rows = groups.map(({title,pins:row},i)=>{
      const x = Math.round((Math.floor(i/10)-(banks-1)/2)*stride);
      const z = (i%10)*6;
      row.forEach((p,k)=>Object.assign(p,{x:x+2*k-row.length+1,z}));
      return {title,x,z,radius:row.length};
    });
    return rows;
  }

  function layout(circuit, signals, adderLayout, chips) {
    const compact = adderLayout === 'panel';
    const {inputs, outputs, issues, steps} = circuit;
    if (issues.length) throw Error('请先修复电路 · ' + issues[0]);
    if (compact && steps.length>512) throw Error("数据包面板最多支持 512 个模块。");
    if (!compact && (inputs.length + outputs.length > 64 || steps.length > 512))
      throw Error('单个面板最多支持 64 个输入输出端和 512 个模块。请拆分电路后导出。');
    const values = circuit.evaluate(signals);
    const pins = [...inputs, ...outputs].map(({name, id, type}, i, all) => ({
      id, type, x: all.length - 1 - 2 * i, value: values[id],
      label: Array.from(String(name || id).replace(/[\u0000-\u001f\u007f§\u2028\u2029\ud800-\udfff]/gu, ' ')).slice(0, 10).join(''),
    }));
    const rows = compact ? panelRows(pins,chips) : undefined;
    // Separate packs can coexist. No user-supplied names or IDs become command identifiers.
    const key = new TextEncoder().encode(json([1, steps, pins, ...(adderLayout ? [adderLayout] : [])]));
    const namespace = 'rsl_' + archive.crc32(key).toString(16).padStart(8, '0');
    const radius = rows ? Math.max(...rows.map(r=>Math.abs(r.x)+r.radius)) : pins.length;
    const depth = rows ? Math.max(...rows.map(r=>r.z))+3 : 3;
    return {namespace, radius, pins, steps, ...(rows ? {rows,depth} : {}), ...(adderLayout ? {adderLayout} : {})};
  }

  function panel({pins, radius, rows}) {
    if (rows) return rows.flatMap(row=>{
      const local = pins.filter(p=>p.z===row.z && Math.abs(p.x-row.x)<=row.radius)
        .map(p=>({...p,x:p.x-row.x}));
      return panel({pins:local,radius:row.radius}).map(b=>{
        const x = b.x+row.x, z = b.z+row.z;
        return {...b,x,z,at:pos(x,b.y,z)};
      });
    });
    const blocks = [];
    function add(x, y, z, block, check = block, properties, label) {
      blocks.push({
        x, y, z, at: pos(x, y, z), block: 'minecraft:' + block,
        check: 'minecraft:' + check, properties, label,
      });
    }
    for (let x = -radius; x <= radius; x++) {
      const pin = pins.find(p => p.x === x);
      const edge = Math.abs(x) === radius;
      const input = pin?.type === 'INPUT';
      const trim = 'polished_deepslate';
      add(x, 0, 0, !pin ? trim : input ? 'cyan_concrete' : 'orange_concrete');
      if (pin && !input) {
        add(x, 1, 0, 'redstone_lamp', 'redstone_lamp', {lit: String(Boolean(pin.value))});
      } else {
        add(x, 1, 0, input ? 'dark_prismarine' : edge ? 'sea_lantern' : trim);
      }
      add(x, 2, 0, pin ? 'smooth_quartz' : trim);
      if (!pin) continue;
      // Quoted SNBT containing a JSON literal. Never interpret label text as a component.
      const line = text => "'" + json({text}).replace(/['\\]/g, '\\$&') + "'";
      const label = line(pin.label);
      const messages = [line(''), label, line(input ? 'INPUT' : 'OUTPUT'), line('')];
      const sign = 'birch_wall_sign[facing=north,waterlogged=false]{is_waxed:1b,front_text:{messages:';
      const board = sign + '[' + messages.join(',') + ']}}';
      add(x, 2, -1, board, board, undefined, label);
      if (input) {
        const properties = {face: 'wall', facing: 'north', powered: String(Boolean(pin.value))};
        const lever = 'lever[face=wall,facing=north';
        add(x, 1, -1, lever + ',powered=' + properties.powered + ']', lever + ']', properties);
      } else {
        add(x, 1, 1, pin.value ? 'redstone_block' : 'black_stained_glass', '#DRIVER');
      }
    }
    return blocks;
  }

  // The origin is at the center of the bottom block. Display models start at
  // its lower corner. Sign text is a block entity, so preview it as text.
  function display({x, y, z, block, properties, label}, tag) {
    const tags = 'Tags:["' + tag + '"]';
    if (label) {
      return 'summon minecraft:text_display ' + pos(x, y + 0.37, z + 0.4) +
        ' {' + tags + ',Rotation:[180f,0f],alignment:"center",text:' + label + '}';
    }
    const state = {Name: block.split('[')[0], Properties: properties};
    const light = properties?.lit === 'true' || block === 'minecraft:sea_lantern'
      ? ',brightness:{block:15,sky:15}' : '';
    return 'summon minecraft:block_display ' + pos(x - 0.5, y, z - 0.5) +
      ' {' + tags + ',block_state:' + json(state) + light + '}';
  }

  // Compute one score per node in the simulator's topological order.
  function logic({pins, steps, namespace}) {
    const lines = [];
    const scores = new Map(steps.map(({id}, i) => [id, '#n' + i + ' ' + namespace]));
    const terminals = new Map(pins.map(p => [p.id, p]));
    for (const {id, type, sources} of steps) {
      const out = scores.get(id);
      const [a, b] = sources.map(s => scores.get(s));
      const test = condition => 'execute store success score ' + out + ' ' + condition;
      if (type === 'INPUT') {
        const {x,z=0} = terminals.get(id);
        const at = pos(x,1,z-1);
        lines.push(test('if block ' + at + ' minecraft:lever[powered=true]'));
      } else if (type === 'OUTPUT') {
        const {x,z=0} = terminals.get(id);
        const at = pos(x,1,z+1);
        const lamp = ' if block ' + pos(x, 1, z) + ' minecraft:redstone_lamp';
        // Only toggle an existing driver if the lamp is still there.
        for (const value of [0, 1]) {
          const off = 'minecraft:black_stained_glass', on = 'minecraft:redstone_block';
          lines.push('execute if score ' + a + ' matches ' + value + lamp +
            ' if block ' + at + ' ' + (value ? off : on) + ' run setblock ' + at + ' ' + (value ? on : off));
        }
      } else if (type === 'NOT') {
        lines.push(test('if score ' + a + ' matches 0'));
      } else if (type === 'XOR' || type === 'XNOR') {
        lines.push(test((type==='XOR' ? 'unless' : 'if')+' score ' + a + ' = ' + b));
      } else {
        const op = {AND: '*=', NAND: '*=', OR: '>', NOR: '>'}[type];
        if (!op) throw Error('暂不支持的逻辑门');
        const set = 'scoreboard players operation ' + out + ' ';
        lines.push(set + '= ' + a, set + op + ' ' + b);
        if (type === 'NAND' || type === 'NOR') lines.push(test('if score ' + out + ' matches 0'));
      }
    }
    return lines;
  }

  function physicalPack(plan, newWorld = false) {
    const {namespace: ns} = plan;
    const compiled = physical.compile(plan);
    // The generated flat world has its grass surface at Y=64. Physical gate
    // coordinates use Y=0 as their base, so lift the entire structure one
    // block above the spawn surface before writing the manifest and commands.
    const blocks = physical.normalizeBlocks(compiled.blocks.map(b => ({...b, y: b.y + 1})));
    physical.validateElectricalContinuity(blocks);
    const files = {
      'pack.mcmeta': json({pack: {pack_format: 15, description: 'Redstone Lab · physical redstone · ' + ns}}),
      'redstone-physical-manifest.json': json({format: 'redstone-lab.physical.v1', namespace: ns, mode: compiled.mode, blocks, chain: compiled.chain, ...(compiled.floors ? {floors:compiled.floors} : {}), ...(compiled.outputs ? {outputs: compiled.outputs.map(o => ({...o, y:o.y+1}))} : {})}),
      ...(newWorld ? {'data/minecraft/tags/functions/tick.json': json({values: [ns + ':tick']})} : {}),
    };
    const call = name => 'function ' + ns + ':' + name;
    const storage = 'storage ' + ns + ':state ';
    const active = 'data ' + storage + 'active';
    const marker = 'type=minecraft:marker,tag=' + ns;
    const posBlock = ({x, y, z, id, properties}) => {
      const state = Object.entries(properties || {}).map(([k, v]) => k + '=' + v).join(',');
      return 'setblock ' + pos(x, y, z) + ' ' + id + (state ? '[' + state + ']' : '') + ' keep';
    };
    const clearBlock = b => 'setblock ' + pos(b.x, b.y, b.z) + ' minecraft:air';
    function write(name, lines) { files['data/' + ns + '/functions/' + name + '.mcfunction'] = lines.join('\n') + '\n'; }
    const clearFlag = storage + 'clear';
    const intactFlag = storage + 'intact';
    const clearScan = [
      'data modify ' + clearFlag + ' set value 1b',
      ...blocks.map(b => 'execute unless block ' + pos(b.x, b.y, b.z) + ' minecraft:air run data modify ' + clearFlag + ' set value 0b'),
      'execute unless data ' + storage + '{clear:1b} run tellraw @s ' + json({text: '目标区域存在方块，物理红石结构已取消放置。', color: 'red'}),
      'execute unless data ' + storage + '{clear:1b} run return 0',
      'data remove ' + clearFlag,
    ];
    const intactScan = [
      'data modify ' + intactFlag + ' set value 1b',
      ...blocks.map(b => 'execute unless block ' + pos(b.x, b.y, b.z) + ' ' + b.id + ' run data modify ' + intactFlag + ' set value 0b'),
      'execute unless data ' + storage + '{intact:1b} run tellraw @s ' + json({text: '检测到物理红石结构被改动，已停止撤销以保护现场。', color: 'red'}),
      'execute unless data ' + storage + '{intact:1b} run return 0',
      'data remove ' + intactFlag,
    ];
    const tick = [];
    if (newWorld) {
      tick.push('execute unless data storage ' + ns + ':state started run data modify storage ' + ns + ':state started set value 1b');
      // New physical worlds already contain their blocks in region data. Mark
      // them active when the player arrives so the installer does not reject
      // the prebuilt structure as a collision. The fallback build path remains
      // available if the region was removed or a user uses the pack elsewhere.
      const anchor = blocks.find(b => b.x === 0 && b.y === 1 && b.z === 0);
      if (anchor) tick.push('execute if data storage ' + ns + ':state started unless data storage ' + ns + ':state active in minecraft:overworld positioned 0.5 64 4.5 if block ~ ~1 ~ ' + anchor.id + ' run data modify storage ' + ns + ':state active set value 1b');
      tick.push('execute if data storage ' + ns + ':state started unless data storage ' + ns + ':state active in minecraft:overworld positioned 0.5 64 4.5 if entity @a[distance=..96] run ' + call('build'));
      write('init', [call('build')]);
    }
    write('tick', tick.length ? tick : ['# physical redstone pack has no tick-time simulator']);
    write('build', [
      'execute unless data storage ' + ns + ':state active run data modify storage ' + ns + ':state clear set value 1b',
      ...blocks.map(b => 'execute unless data storage ' + ns + ':state active unless block ' + pos(b.x, b.y, b.z) + ' minecraft:air run data remove storage ' + ns + ':state clear'),
      'execute unless data storage ' + ns + ':state active unless data storage ' + ns + ':state clear run tellraw @s ' + json({text: '目标区域存在方块，物理红石结构已取消放置。', color: 'red'}),
      'execute unless data storage ' + ns + ':state active if data storage ' + ns + ':state clear run summon minecraft:marker ~ ~ ~ {Tags:["' + ns + '"]}',
      'execute unless data storage ' + ns + ':state active if data storage ' + ns + ':state clear as @e[type=minecraft:marker,tag=' + ns + ',distance=..0.01,limit=1] at @s run function ' + ns + ':install',
    ]);
    write('install', [
      ...blocks.map(posBlock),
      'data modify ' + storage + 'active set value 1b',
      'data remove ' + clearFlag,
      'tellraw @s ' + json({text: '已放置物理红石结构。此模式不依赖记分板计算。', color: 'green'}),
    ]);
    write('undo', [
      'data modify ' + intactFlag + ' set value 1b',
      ...blocks.map(b => 'execute unless block ' + pos(b.x, b.y, b.z) + ' ' + b.id + ' run data remove ' + intactFlag),
      'execute unless data ' + intactFlag + ' run tellraw @s ' + json({text: '检测到物理红石结构被改动，已停止撤销以保护现场。', color: 'red'}),
      ...blocks.slice().reverse().map(b => 'execute if data ' + intactFlag + ' run ' + clearBlock(b)),
      'execute if data ' + intactFlag + ' run data remove ' + storage + 'active',
      'execute if data ' + intactFlag + ' run kill @e[type=minecraft:marker,tag=' + ns + ',distance=..2]',
      'data remove ' + intactFlag,
      'tellraw @s ' + json({text: '已拆除物理红石结构。', color: 'green'}),
    ]);
    write('place', [call('build')]);
    write('preview', ['tellraw @s ' + json({text: '物理红石预览请在游戏中执行 /' + call('place') + '。当前导出包含真实红石方块。', color: 'aqua'})]);
    return files;
  }

  function pack(plan, newWorld = false, options = {}) {
    if (options.mode === 'physical') return physicalPack(plan, newWorld);
    const {namespace: ns, radius} = plan;
    const files = {
      'pack.mcmeta': json({pack: {pack_format: 15, description: 'Redstone Lab · Java 1.20.1 · ' + ns}}),
      'data/minecraft/tags/functions/tick.json': json({values: [ns + ':tick']}),
    };
    function write(name, lines) {
      files['data/' + ns + '/functions/' + name + '.mcfunction'] = lines.join('\n') + '\n';
    }
    const call = name => 'function ' + ns + ':' + name;
    const storage = 'storage ' + ns + ':state ';
    const active = 'data ' + storage + 'active';
    const preview = 'data ' + storage + 'preview';
    const marker = 'type=minecraft:marker,tag=' + ns;
    const guard = [
      'execute unless dimension minecraft:overworld run return 0',
      'execute unless entity @s[' + marker + ',distance=..0.01] run return 0',
    ];
    const tag = ns + '_preview';
    const cleanup = ['block_display', 'text_display'].map(type =>
      'kill @e[type=minecraft:' + type + ',tag=' + tag + ']');
    const count = '#count ' + ns;
    const tell = (text, color = 'gold') => 'tellraw @s ' + json({text, color});
    const rows = plan.rows || [{x:0,z:0,radius}];
    const columns = rows.flatMap(row=>Array.from({length:row.radius*2+1},(_,i)=>({
      x:row.x+i-row.radius,z:row.z
    })));
    const blocks = panel(plan);
    const clear = 'score ' + count + ' matches ' + columns.length;
    const nearby = '@e[' + marker + ',distance=..96,limit=1]';
    const loaded = columns.filter(({z},i)=>i%16===0 || columns[i-1]?.z!==z || columns[i+1]?.z!==z)
      .flatMap(({x,z})=>[z-1,z+1].map(d=>'if loaded '+pos(x,0,d))).join(' ');
    const here = 'if entity @s[type=minecraft:player] if dimension minecraft:overworld align xyz positioned ~0.5 ~ ~4.5';
    const tick = [];
    if (newWorld) {
      // Wait for a player and all target chunks. Never rebuild after an undo.
      tick.push('execute in minecraft:overworld unless data storage ' + ns + ':state started ' +
        'positioned 0.5 64 4.5 if entity @a[distance=..96] ' + loaded + ' run ' + call('init'));
      write('init', ['data modify storage ' + ns + ':state started set value 1b', call('build')]);
    }
    const drop = 'scoreboard objectives remove ' + ns;
    const timer = '#ttl ' + ns;
    tick.push(
      'execute if ' + preview + ' run scoreboard players remove ' + timer + ' 1',
      'execute if ' + preview + ' unless score ' + timer + ' matches 1.. run ' + call('expire'),
      // A chunk can unload before expiry. Remove its stale displays when it returns.
      ...cleanup.map(line => 'execute unless ' + preview + ' in minecraft:overworld run ' + line),
      'execute if ' + active + ' in minecraft:overworld as @e[' + marker + ',limit=1] at @s ' +
        loaded + ' run ' + call('update'),
    );
    write('tick', tick);
    write('expire', [
      'execute unless ' + preview + ' run return 0',
      'execute if ' + active + ' run return 0',
      ...cleanup,
      'data remove ' + storage + 'preview',
      drop,
    ]);
    write('update', [
      ...guard,
      'execute unless ' + active + ' run return 0',
      ...logic(physical.expandCompositeModules(plan) || plan),
    ]);

    for (const [command, action] of [['preview', 'outline'], ['place', 'build']]) {
      write(command, [
        'execute unless dimension minecraft:overworld run ' + tell('请在主世界执行。'),
        'execute if ' + active + ' run ' + tell('这个面板已放置。如需移动，请先在原址附近执行 /' + call('undo')),
        'execute unless ' + active + ' ' + here + ' run ' + call(action),
      ]);
    }
    // Positive predicates fail closed, including outside the build height and unloaded chunks.
    const scan = [
      'execute unless dimension minecraft:overworld run return 0',
      'execute if ' + active + ' run return 0',
      'execute if ' + preview + ' run ' + call('expire'),
      // Refuse a collision instead of using or deleting another pack's objective.
      'execute store success ' + storage + 'created byte 1 run scoreboard objectives add ' + ns + ' dummy',
      'execute unless data ' + storage + '{created:1b} run ' + tell('记分板名称冲突，已取消操作。', 'red'),
      'execute unless data ' + storage + '{created:1b} run return 0',
      'data remove ' + storage + 'created',
      'scoreboard players set ' + count + ' 0',
      ...columns.map(({x,z:base}) => {
        const air = [];
        for (let y = 0; y < 3; y++) for (let z = -1; z <= 1; z++)
          air.push('if block ' + pos(x, y, base+z) + ' minecraft:air');
        return 'execute ' + air.join(' ') + ' run scoreboard players add ' + count + ' 1';
      }),
      ...rows.map(row=>'execute align xyz positioned ' + pos(row.x-row.radius,0,row.z-1) + ' if entity @a[dx=' + row.radius * 2 +
        ',dy=2,dz=2] run scoreboard players set ' + count + ' 0'),
      // Reading a removed objective aborts just that command, even for "unless".
      // Keep the result outside the scoreboard until the function has returned.
      'execute store success ' + storage + 'clear byte 1 if ' + clear,
      'execute unless data ' + storage + '{clear:1b} run ' + tell('需要一整块空地。请检查方块、玩家、世界高度及区块加载。', 'red'),
      'execute unless data ' + storage + '{clear:1b} run ' + drop,
      'execute unless data ' + storage + '{clear:1b} run return 0',
      'data remove ' + storage + 'clear',
    ];
    write('outline', [
      'execute unless entity @s[type=minecraft:player] run return 0',
      ...scan,
      'data modify ' + storage + 'preview set value 1b',
      'scoreboard players set ' + timer + ' 200',
      ...blocks.map(block => display(block, tag)),
      tell('模型预览持续 10 秒。保持站位，执行 /' + call('place'), 'green'),
    ]);
    write('build', [
      ...scan,
      'summon minecraft:marker ~ ~ ~ {Tags:["' + ns + '"]}',
      'execute as @e[' + marker + ',distance=..0.01,limit=1] at @s run ' + call('install'),
      'execute unless ' + active + ' run ' + drop,
      'execute if ' + active + ' run ' + tell('面板已放置。拨动青色底座上的拉杆，观察橙色底座上的红石灯。', 'aqua'),
    ]);
    write('install', [
      ...guard,
      'execute if ' + active + ' run return 0',
      'execute unless ' + clear + ' run return 0',
      'data modify storage ' + ns + ':state active set value 1b',
      ...blocks.map(({at, block}) => 'setblock ' + at + ' ' + block + ' keep'),
      call('update'),
    ]);
    write('undo', [
      'execute unless entity @s[type=minecraft:player] run return 0',
      'execute unless entity ' + nearby + ' run ' + tell('请靠近已放置的面板，确认所在维度和数据包编号。'),
      'execute unless entity ' + nearby + ' run return 0',
      'execute if dimension minecraft:overworld if ' + active + ' as ' + nearby + ' at @s run ' + call('check'),
      'execute if ' + active + ' run ' + tell('面板已改动或未完全加载，已取消撤销。', 'red'),
      'execute unless ' + active + ' run ' + tell('已拆除面板。可以重新选址，或退出游戏后移除数据包。', 'green'),
    ]);
    const intact = 'score ' + count + ' matches ' + blocks.length;
    write('check', [
      ...guard,
      'execute unless ' + active + ' run return 0',
      'scoreboard players set ' + count + ' 0',
      ...blocks.flatMap(({at, check}) => (check === 'minecraft:#DRIVER' ?
        ['minecraft:black_stained_glass', 'minecraft:redstone_block'] : [check]).map(block =>
          'execute if block ' + at + ' ' + block + ' run scoreboard players add ' + count + ' 1')),
      'execute store success ' + storage + 'intact byte 1 if ' + intact,
      'execute unless data ' + storage + '{intact:1b} run return 0',
      'data remove ' + storage + 'intact',
      ...blocks.slice().reverse().map(({at}) => 'setblock ' + at + ' minecraft:air'),
      'data remove storage ' + ns + ':state active',
      drop,
      'kill @s',
    ]);
    return files;
  }

  return {layout, pack, physicalPack};
})();

if (typeof module !== 'undefined') module.exports = Minecraft;
