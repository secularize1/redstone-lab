const test = require('node:test');
const assert = require('node:assert/strict');
const {gunzipSync, deflateRawSync, inflateSync} = require('node:zlib');
const {zip, world, crc32, openAssets} = require('../minecraft-archive.js');

// Read the central directory independently of local file order, as Java does.
function unzip(bytes) {
  const buf = Buffer.from(bytes);
  const end = buf.length - 22;
  assert.equal(buf.readUInt32LE(end), 0x06054b50);
  let pos = buf.readUInt32LE(end + 16);
  assert.equal(pos + buf.readUInt32LE(end + 12), end);
  const files = {};
  for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
    assert.equal(buf.readUInt32LE(pos), 0x02014b50);
    const offset = buf.readUInt32LE(pos + 42);
    const length = buf.readUInt16LE(pos + 28);
    const name = buf.toString('utf8', pos + 46, pos + 46 + length);
    assert.equal(buf.readUInt32LE(offset), 0x04034b50);
    assert.equal(buf.readUInt16LE(offset + 8), 0);
    assert.equal(buf.toString('utf8', offset + 30, offset + 30 + length), name);
    const start = offset + 30 + length;
    files[name] = buf.subarray(start, start + buf.readUInt32LE(pos + 24));
    pos += 46 + length;
  }
  assert.equal(pos, end);
  return files;
}

function readRoot(buf) {
  let pos = 0;
  function read(type) {
    switch (type) {
      case 1: return buf.readInt8(pos++);
      case 3: return buf.readInt32BE((pos += 4) - 4);
      case 4: return buf.readBigInt64BE((pos += 8) - 8);
      case 5: return buf.readFloatBE((pos += 4) - 4);
      case 7: { const size = read(3); const data = buf.subarray(pos,pos+size); pos+=size; return data; }
      case 12: return Array.from({length: read(3)},()=>read(4));
      case 8: {
        const size = buf.readUInt16BE(pos);
        pos += 2;
        const value = buf.toString('utf8', pos, pos + size);
        pos += size;
        return value;
      }
      case 9: {
        const child = read(1);
        return Array.from({length: read(3)}, () => read(child));
      }
      case 10: {
        const value = {};
        for (let child = read(1); child; child = read(1)) value[read(8)] = read(child);
        return value;
      }
      default: assert.fail('Unexpected NBT tag ' + type);
    }
  }
  assert.equal(read(1), 10);
  assert.equal(read(8), '');
  const root = read(10);
  assert.equal(pos, buf.length);
  return root;
}
function readLevel(dat) { return readRoot(gunzipSync(dat)).Data; }

const pack = {
  'pack.mcmeta': JSON.stringify({pack: {pack_format: 15, description: '红石实验室'}}),
  'data/lab/functions/run.mcfunction': 'say 你好\n',
};
const options = {folder: 'Redstone_Lab-1', name: '红石实验室', spawnX: -14, spawnZ: 7};

test('ZIP preserves UTF-8 and binary entries, with a standard CRC32', () => {
  const bytes = zip({'test': '123456789', '文件.dat': Uint8Array.of(0, 128, 255), ...pack});
  assert.equal(Buffer.from(bytes).readUInt32LE(14), 0xcbf43926);
  const files = unzip(bytes);
  assert.deepEqual([...files['文件.dat']], [0, 128, 255]);
  for (const [path, content] of Object.entries(pack)) assert.equal(files[path].toString(), content);
});

const model = 'assets/minecraft/models/block/mock.json';

test('client JAR exposes only local Minecraft JSON and PNG entries and checks integrity', async () => {
  const hidden = ['Main.class', 'assets/other/test.json', 'assets/minecraft/code.js'];
  const png = 'assets/minecraft/textures/block/mock.png';
  const jar = zip({[model]: '{}', [png]: Uint8Array.of(137, 80), ...Object.fromEntries(hidden.map(p => [p, 'x']))});
  const read = await openAssets(new Blob([jar]));
  assert.equal(new TextDecoder().decode(await read(model)), '{}');
  assert.deepEqual([...await read(png)], [137, 80]);
  for (const path of [...hidden, 'assets/minecraft/../mock.json', model + '.json'])
    await assert.rejects(read(path), /缺少资源/);
  jar[30 + model.length] ^= 1;
  const corrupt = await openAssets(new Blob([jar]));
  await assert.rejects(corrupt(model), /损坏/);
  await assert.rejects(openAssets(new Blob([jar.slice(0, -1)])), /损坏/);
  await assert.rejects(openAssets(new Blob([zip({'Main.class': 'x'})])), /未找到原版资源/);
});

test('client JAR reads raw DEFLATE and bounds the actual inflated size', async t => {
  try { new DecompressionStream('deflate-raw'); }
  catch { return t.skip('This Node version lacks raw DEFLATE support'); }
  const data = Buffer.from('{"model":"mock"}');
  const jar = Buffer.from(zip({[model]: deflateRawSync(data)}));
  const dir = jar.readUInt32LE(jar.length - 6);
  jar.writeUInt16LE(8, 8);
  jar.writeUInt16LE(8, dir + 10);
  jar.writeUInt32LE(crc32(data), 14);
  jar.writeUInt32LE(crc32(data), dir + 16);
  jar.writeUInt32LE(data.length, 22);
  jar.writeUInt32LE(data.length, dir + 24);
  const read = await openAssets(new Blob([jar]));
  assert.deepEqual(Buffer.from(await read(model)), data);
  for (const size of [2, 0xffffffff]) {
    jar.writeUInt32LE(size, dir + 24);
    const invalid = await openAssets(new Blob([jar]));
    await assert.rejects(invalid(model), /损坏|解压失败/);
  }
});

test('world ZIP has a single save, readable level.dat and its enabled flat-world datapack', async () => {
  const files = unzip(await world(pack, options));
  assert.equal(Object.keys(files).length, Object.keys(pack).length + 1);
  for (const [path, content] of Object.entries(pack)) {
    assert.equal(files[options.folder + '/datapacks/redstone_lab/' + path].toString(), content);
  }
  const data = readLevel(files[options.folder + '/level.dat']);
  assert.equal(data.DataVersion, 3465);
  assert.equal(data.Version.Name, '1.20.1');
  assert.equal(data.LevelName, options.name);
  assert.deepEqual(data.DataPacks.Enabled, ['vanilla', 'file/redstone_lab']);
  assert.deepEqual([data.SpawnX, data.SpawnY, data.SpawnZ, data.SpawnAngle], [-14, 64, 7, 0]);
  assert.equal(data.initialized, 1);
  assert.equal(data.GameType, 1);
  assert.equal(data.allowCommands, 1);
  assert.equal(data.GameRules.spawnRadius, '0');
  assert.equal(data.GameRules.doMobSpawning, 'false');
  assert.equal(data.WorldGenSettings.generate_features, 0);
  assert.equal(data.WorldGenSettings.seed, 0n);
  const gen = data.WorldGenSettings.dimensions['minecraft:overworld'].generator;
  assert.equal(gen.type, 'minecraft:flat');
  assert.equal(gen.settings.layers.at(-1).block, 'minecraft:grass_block');
  assert.equal(gen.settings.layers.reduce((y, layer) => y + layer.height, -64), data.SpawnY);
});

test('rejects unsafe paths, invalid folders and noninteger coordinates', async () => {
  for (const name of ['../bad', 'a/../../bad', 'a\\bad', 'd:file', '/root'])
    assert.throws(() => zip({[name]: 'bad'}), /路径/);
  for (const folder of ['../other', 'back/up', 'CON', '', undefined])
    await assert.rejects(world(pack, {...options, folder}), /目录名/);
  await assert.rejects(world(pack, {...options, name: '  '}), /存档名称/);
  await assert.rejects(world(pack, {...options, spawnZ: 0.5}), /出生点/);
});

test('physical world export embeds region chunks with the redstone structure', async () => {
  const manifest = JSON.stringify({format: 'redstone-lab.physical.v1', blocks: [
    {x: 0, y: 1, z: 0, id: 'minecraft:smooth_stone', properties: {}},
    {x: 1, y: 2, z: 0, id: 'minecraft:redstone_wire', properties: {}},
  ]});
  const files = unzip(await world({'redstone-physical-manifest.json': manifest}, {
    folder: 'physical_test', name: 'Physical', spawnX: 0, spawnZ: 0,
  }));
  const region = files['physical_test/region/r.0.0.mca'];
  assert.ok(region);
  assert.equal(region.readUInt32BE(0) > 0, true);
  assert.equal(region.readUInt8(3) > 0, true);
});


test('physical region chunks contain a valid NBT root and chunk coordinates', async () => {
  const manifest = JSON.stringify({format: 'redstone-lab.physical.v1', blocks: [
    {x: 0, y: 1, z: 0, id: 'minecraft:smooth_stone', properties: {}},
  ]});
  const files = unzip(await world({'redstone-physical-manifest.json': manifest}, {
    folder: 'nbt_test', name: 'NBT', spawnX: 0, spawnZ: 0,
  }));
  const region = files['nbt_test/region/r.0.0.mca'];
  const sector = region.readUIntBE(0, 3) * 4096;
  const length = region.readUInt32BE(sector);
  assert.equal(region[sector + 4], 2);
  const chunk = inflateSync(region.subarray(sector + 5, sector + 4 + length));
  assert.equal(chunk[0], 10);
  assert.equal(chunk.readUInt16BE(1), 0);
  assert.equal(chunk[3], 3);
  assert.equal(chunk.subarray(6, 17).toString(), 'DataVersion');
  assert.ok(chunk.includes(Buffer.from('SkyLight')));
  assert.ok(chunk.includes(Buffer.from('BlockLight')));
});

test('physical region preserves per-block states and Java padded palettes', async () => {
  const blocks = [
    {x:0,y:1,z:0,id:'minecraft:lever',properties:{facing:'north',powered:'false',face:'wall'}},
    {x:1,y:1,z:0,id:'minecraft:lever',properties:{facing:'south',powered:'true',face:'wall'}},
    {x:2,y:1,z:0,id:'minecraft:repeater',properties:{facing:'north',powered:'true',locked:'false',delay:'1'}},
    {x:3,y:1,z:0,id:'minecraft:repeater',properties:{facing:'west',powered:'false',locked:'false',delay:'1'}},
    ...Array.from({length:16},(_,power)=>({x:power,y:2,z:1,id:'minecraft:redstone_wire',
      properties:{north:'none',east:'side',south:power%2?'up':'none',west:'side',power:String(power)}})),
  ];
  const files = unzip(await world({'redstone-physical-manifest.json': JSON.stringify({blocks})},
    {folder:'states',name:'States',spawnX:0,spawnZ:0}));
  const region=files['states/region/r.0.0.mca'], sector=region.readUIntBE(0,3)*4096, length=region.readUInt32BE(sector);
  const chunk=readRoot(inflateSync(region.subarray(sector+5,sector+4+length)));
  const {palette,data}=chunk.sections.find(s=>s.Y===4).block_states;
  assert.ok(palette.length>16);
  const bits=Math.max(4,Math.ceil(Math.log2(palette.length))), perWord=Math.floor(64/bits);
  assert.equal(data.length,Math.ceil(4096/perWord));
  for(const b of blocks){
    const index=((b.y&15)<<8)|((b.z+4)<<4)|b.x;
    const id=Number((data[Math.floor(index/perWord)]>>BigInt(index%perWord*bits))&((1n<<BigInt(bits))-1n));
    assert.deepEqual(palette[id],{Name:b.id,Properties:b.properties});
  }
});

test('the sixteenth adder floor survives Anvil section serialization', async () => {
  const blocks = [{x:7,y:77,z:0,id:'minecraft:redstone_lamp',properties:{lit:'true'}}];
  const files = unzip(await world({'redstone-physical-manifest.json':JSON.stringify({blocks})},
    {folder:'tower',name:'Tower',spawnX:0,spawnZ:0}));
  const region = files['tower/region/r.0.0.mca'];
  const sector = region.readUIntBE(0,3)*4096;
  const chunk = readRoot(inflateSync(region.subarray(sector+5,sector+4+region.readUInt32BE(sector))));
  const top = chunk.sections.find(s=>s.Y===8).block_states;
  const index = (141%16)*256 + 4*16 + 7;
  const id = Number((top.data[Math.floor(index/16)] >> BigInt((index%16)*4)) & 15n);
  assert.deepEqual(top.palette[id],{Name:'minecraft:redstone_lamp',Properties:{lit:'true'}});
});

test('direct ZIP import reads an editor snapshot from either export target',async()=>{
  const {readProject} = require('../minecraft-archive.js');
  const project = {format:'redstone-lab.editor.v1',nodes:[],wires:[],signals:{},folded:false};
  const files = {'redstone-project.rsl.json':JSON.stringify(project)};
  const bytes = await world(files,{folder:'Demo',name:'Demo',spawnX:0,spawnZ:0});
  for (const data of [zip(files),bytes,await require('../minecraft-archive.js').compactZip(files)])
    assert.deepEqual(await readProject(new Blob([data])),project);
  await assert.rejects(readProject(new Blob([zip({'pack.mcmeta':'{}'})])),/唯一工程/);
  await assert.rejects(readProject(new Blob([zip({...files,'Demo/datapacks/redstone_lab/redstone-project.rsl.json':'{}'})])),/唯一工程/);
});

test('compressed world uses raw ZIP deflate and preserves snapshot bytes',async()=>{
  const {readProject} = require('../minecraft-archive.js');
  const project = {label:'进位加法器'.repeat(2048)};
  const files = {'redstone-project.rsl.json':JSON.stringify(project)};
  const bytes = await world(files,{folder:'Compact',name:'Compact',spawnX:0,spawnZ:0,compress:true});
  assert.ok(bytes.length<JSON.stringify(project).length);
  assert.deepEqual(await readProject(new Blob([bytes])),project);
});
