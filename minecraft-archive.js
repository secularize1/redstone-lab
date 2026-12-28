// Java Edition 1.20.1. All output is built in memory, including level.dat.
const MinecraftArchive = (() => {
  const utf8 = new TextEncoder();

  function crc32(bytes) {
    let crc = -1;
    for (const byte of bytes) {
      crc ^= byte;
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return ~crc >>> 0;
  }

  function zipEntries(files) {
    return Object.entries(files).map(([path, content]) => {
      if (path.split('/').some(part => !part || /[\\:\x00-\x1f]|[. ]$/.test(part)))
        throw Error('无效的压缩包路径');
      const name = utf8.encode(path);
      const data = typeof content === 'string' ? utf8.encode(content) : content;
      if (!(data instanceof Uint8Array) || name.length > 65535) throw Error('无效的压缩包文件');
      return {name, data, method:0, originalSize:data.length, crc:crc32(data)};
    });
  }

  function zip(files) {
    return writeZip(zipEntries(files));
  }

  // Compress one entry at a time to limit peak memory for large block manifests.
  async function compactZip(files) {
    const entries = zipEntries(files);
    for (const entry of entries) {
      if (entry.originalSize<256) continue;
      let compressor;
      try { compressor = new CompressionStream('deflate-raw'); }
      catch { break; } // Older browsers can still use STORE.
      const stream = new Blob([entry.data]).stream().pipeThrough(compressor);
      const packed = new Uint8Array(await new Response(stream).arrayBuffer());
      if (packed.length<entry.originalSize) {
        entry.data = packed;
        entry.method = 8;
      }
    }
    return writeZip(entries);
  }

  function writeZip(entries) {
    const size = entries.reduce((n, e) => n + 76 + 2 * e.name.length + e.data.length, 22);
    if (size >= 0xffffffff || entries.length >= 65535) throw Error('压缩包过大');
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    let pos = 0;
    const short = n => { view.setUint16(pos, n, true); pos += 2; };
    const int = n => { view.setUint32(pos, n, true); pos += 4; };
    const put = chunk => { bytes.set(chunk, pos); pos += chunk.length; };

    for (const entry of entries) {
      const {name, data} = entry;
      entry.offset = pos;
      int(0x04034b50);
      short(20); short(0x800); short(entry.method); // UTF-8, STORE or DEFLATE
      short(0); short(33); // 1980-01-01
      int(entry.crc); int(data.length); int(entry.originalSize);
      short(name.length); short(0);
      put(name); put(data);
    }
    const directory = pos;
    for (const {name, offset} of entries) {
      int(0x02014b50); short(20);
      put(bytes.subarray(offset + 4, offset + 30)); // common header fields
      short(0); short(0); short(0); int(0); int(offset);
      put(name);
    }
    const length = pos - directory;
    int(0x06054b50); short(0); short(0);
    short(entries.length); short(entries.length);
    int(length); int(directory); short(0);
    return bytes;
  }

  // Read just the ZIP directory and requested assets from a local client JAR.
  // Never load Java classes or extract files to disk.
  async function openAssets(file) {
    return zipReader(file,false);
  }

  async function readProject(file) {
    const read = await zipReader(file,true);
    const bytes = await read();
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  async function zipReader(file,project) {
    const limit = 1024 * 1024;
    const decode = new TextDecoder();
    function check(ok) {
      if (!ok) throw Error(project ? '工程 ZIP 损坏或格式不支持。' : '客户端 JAR 损坏或格式不支持，请选择 Minecraft Java 1.20.1 的游戏文件。');
    }
    const view = async (start, size) => new DataView(await file.slice(start, start + size).arrayBuffer());
    const u16 = (v, i) => v.getUint16(i, true);
    const u32 = (v, i) => v.getUint32(i, true);
    const nameAt = (v, i, n) => decode.decode(new Uint8Array(v.buffer, i, n));
    // The ZIP end record may be followed by a comment of up to 65535 bytes.
    const base = Math.max(0, file.size - 65535 - 22);
    const tail = await view(base, file.size - base);
    let end = tail.byteLength - 22;
    while (end >= 0 && (u32(tail, end) !== 0x06054b50 ||
      end + 22 + u16(tail, end + 20) !== tail.byteLength)) end--;
    check(end >= 0 && u32(tail, end + 4) === 0);
    const count = u16(tail, end + 10);
    const length = u32(tail, end + 12);
    const offset = u32(tail, end + 16);
    check(count === u16(tail, end + 8) && count < 65535 && length <= 8 * limit && offset + length === base + end);
    const dir = await view(offset, length);
    const assets = new Map();
    let pos = 0;
    for (let i = 0; i < count; i++) {
      check(pos + 46 <= length && u32(dir, pos) === 0x02014b50);
      const n = u16(dir, pos + 28);
      const next = pos + 46 + n + u16(dir, pos + 30) + u16(dir, pos + 32);
      check(next <= length);
      const path = n <= 256 ? nameAt(dir, pos + 46, n) : '';
      const source = /^(?:[A-Za-z0-9_-]+\/datapacks\/redstone_lab\/)?redstone-project\.rsl\.json$/;
      if (project ? source.test(path) : /^assets\/minecraft\/(?:[\w-]+\/)*[\w-]+\.(json|png)$/.test(path)) {
        check(!assets.has(path));
        assets.set(path, pos);
      }
      pos = next;
    }
    check(pos === length);
    if (project && assets.size!==1) throw Error('请选择包含唯一工程文件的 Redstone Lab 存档或数据包 ZIP。');
    if (!assets.size) throw Error('未找到原版资源，请选择 Minecraft 客户端 JAR。');
    return async path => {
      if (project) path = assets.keys().next().value;
      const p = assets.get(path);
      if (p === undefined) throw Error('客户端 JAR 缺少资源 ' + path);
      const method = u16(dir, p + 10);
      const packed = u32(dir, p + 20), size = u32(dir, p + 24);
      const start = u32(dir, p + 42);
      check(!(u16(dir, p + 8) & 1) && (method === 0 || method === 8));
      check(packed <= limit && size <= limit && start + 30 + path.length <= offset);
      const header = await view(start, 30 + path.length);
      check(u32(header, 0) === 0x04034b50 && u16(header, 8) === method &&
        u16(header, 26) === path.length && nameAt(header, 30, path.length) === path);
      const data = start + 30 + path.length + u16(header, 28);
      check(data + packed <= offset);
      const block = file.slice(data, data + packed);
      let stream = block.stream();
      if (method === 8) {
        try { stream = stream.pipeThrough(new DecompressionStream('deflate-raw')); }
        catch { throw Error('请使用支持 DEFLATE 解压的新版浏览器。'); }
      }
      // Enforce the declared size while inflating, even if the directory lies.
      const bytes = new Uint8Array(size);
      const reader = stream.getReader();
      let written = 0;
      try {
        while (true) {
          const {done, value} = await reader.read();
          if (done) break;
          bytes.set(value, written);
          written += value.length;
        }
      } catch {
        await reader.cancel().catch(() => {});
        throw Error(project ? '工程 ZIP 解压失败。' : '客户端 JAR 资源解压失败。');
      }
      check(written === size && crc32(bytes) === u32(dir, p + 16));
      return bytes;
    };
  }

  // Only the NBT types used by level.dat. Java's writeUTF encodes UTF-16
  // code units separately, including the two halves of a supplementary glyph.
  function nbt(root) {
    const bytes = [10, 0, 0]; // unnamed root compound
    const int = n => bytes.push(n >>> 24, n >>> 16, n >>> 8, n);
    function text(s) {
      const start = bytes.length;
      bytes.push(0, 0);
      for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c && c < 128) bytes.push(c);
        else if (c < 2048) bytes.push(192 | (c >> 6), 128 | (c & 63));
        else bytes.push(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63));
      }
      const size = bytes.length - start - 2;
      if (size > 65535) throw Error('存档名称过长');
      bytes[start] = size >> 8;
      bytes[start + 1] = size & 255;
    }
    function tag(value, key) {
      if (key === 'SpawnAngle') return 5;
      if (typeof value === 'boolean' || key === 'Difficulty') return 1;
      if (typeof value === 'number') return 3;
      if (typeof value === 'bigint') return 4;
      if (typeof value === 'string') return 8;
      return Array.isArray(value) ? 9 : 10;
    }
    function write(type, value) {
      switch (type) {
        case 1: bytes.push(Number(value)); break;
        case 3: int(value); break;
        case 4: int(Number(value >> 32n)); int(Number(value & 0xffffffffn)); break;
        case 5: {
          const buffer = new DataView(new ArrayBuffer(4));
          buffer.setFloat32(0, value);
          int(buffer.getUint32(0));
          break;
        }
        case 8: text(value); break;
        case 9: {
          const child = value.length ? tag(value[0]) : 0;
          bytes.push(child);
          int(value.length);
          for (const item of value) write(child, item);
          break;
        }
        case 10:
          for (const [key, item] of Object.entries(value)) {
            const child = tag(item, key);
            bytes.push(child);
            text(key);
            write(child, item);
          }
          bytes.push(0);
      }
    }
    write(10, root);
    return Uint8Array.from(bytes);
  }

  // Minimal Java Anvil writer used for physical worlds. It writes complete
  // chunks around the generated circuit, so the redstone blocks exist before
  // any datapack tick runs.
  function nbtTyped(root) {
    const bytes = [];
    const u8 = n => bytes.push(n & 255);
    const i32 = n => { const v = Number(n) | 0; u8(v >>> 24); u8(v >>> 16); u8(v >>> 8); u8(v); };
    const text = s => { const data = utf8.encode(String(s)); if (data.length > 65535) throw Error('NBT 字符串过长'); u8(data.length >>> 8); u8(data.length); for (const b of data) u8(b); };
    const kind = value => value && value.__nbt ? value.type : typeof value === 'string' ? 8 : typeof value === 'number' ? 3 : Array.isArray(value) ? 9 : 10;
    const payload = (type, value) => {
      if (value && value.__nbt) { type = value.type; value = value.value; }
      if (type === 1) u8(value);
      else if (type === 2) { u8(value >>> 8); u8(value); }
      else if (type === 3) i32(value);
      else if (type === 4) { let v = BigInt(value); for (let i = 7; i >= 0; i--) u8(Number((v >> BigInt(i * 8)) & 255n)); }
      else if (type === 5 || type === 6) { const view = new DataView(new ArrayBuffer(type === 5 ? 4 : 8)); if (type === 5) view.setFloat32(0, value); else view.setFloat64(0, value); for (let i = view.byteLength - 1; i >= 0; i--) u8(view.getUint8(i)); }
      else if (type === 8) text(value);
      else if (type === 7) { i32(value.length); for (const x of value) u8(x); }
      else if (type === 11) { i32(value.length); for (const x of value) i32(x); }
      else if (type === 12) { i32(value.length); for (const x of value) { let v = BigInt(x); for (let i = 7; i >= 0; i--) u8(Number((v >> BigInt(i * 8)) & 255n)); } }
      else if (type === 9) { const list = value.value ?? value; const child = value.itemType ?? (list.length ? kind(list[0]) : 0); u8(child); i32(list.length); for (const x of list) payload(child, x); }
      else { for (const [key, item] of Object.entries(value)) { const child = kind(item); u8(child); text(key); payload(child, item); } u8(0); }
    };
    const rootType = kind(root); u8(rootType); u8(0); u8(0); payload(rootType, root);
    return Uint8Array.from(bytes);
  }
  const nbyte = value => ({__nbt: true, type: 1, value});
  const nint = value => ({__nbt: true, type: 3, value});
  const nlong = value => ({__nbt: true, type: 4, value: BigInt(value)});
  const nlist = (itemType, value) => ({__nbt: true, type: 9, itemType, value});
  const nlongArray = value => ({__nbt: true, type: 12, value});
  const nbyteArray = value => ({__nbt: true, type: 7, value});

  function packedValues(values, bits) {
    // Java 1.20.1 stores floor(64 / bits) entries per long; entries
    // never straddle two longs (including 5-bit palettes and 9-bit heights).
    const perWord = Math.floor(64 / bits);
    const words = Array(Math.ceil(values.length / perWord)).fill(0n);
    const mask = (1n << BigInt(bits)) - 1n;
    values.forEach((value, i) => {
      const word = Math.floor(i / perWord), shift = (i % perWord) * bits;
      words[word] |= (BigInt(value) & mask) << BigInt(shift);
    });
    return words;
  }

  async function physicalRegions(manifest, spawnX, spawnZ) {
    const byRegion = new Map();
    const blocks = manifest?.blocks || [];
    // The new-world tick source is positioned at (spawnX + 0.5, 64, spawnZ + 4.5).
    // Keep direct region blocks at that same origin so prebuilt detection and
    // the optional installer address identical coordinates.
    const absolute = blocks.map(b => ({...b, x: b.x + spawnX, y: b.y + 64, z: b.z + spawnZ + 4}));
    const floor16 = n => Math.floor(n / 16), local16 = n => ((n % 16) + 16) % 16;
    for (const b of absolute) {
      const cx = floor16(b.x), cz = floor16(b.z), key = cx + ',' + cz;
      if (!byRegion.has(key)) byRegion.set(key, new Map());
      byRegion.get(key).set(b.x + ',' + b.y + ',' + b.z, b);
    }
    const chunks = new Map();
    for (const [key, placed] of byRegion) {
      const [cx, cz] = key.split(',').map(Number);
      const chunkKey = cx + ',' + cz;
      chunks.set(chunkKey, {cx, cz, placed});
    }
    // Include every chunk covered by the structure. Empty neighboring chunks
    // are left to the flat generator and need no region entry.
    const regionGroups = new Map();
    for (const chunk of chunks.values()) {
      const rx = Math.floor(chunk.cx / 32), rz = Math.floor(chunk.cz / 32), key = rx + ',' + rz;
      if (!regionGroups.has(key)) regionGroups.set(key, []);
      regionGroups.get(key).push(chunk);
    }
    const compressed = async raw => new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
    const state = (id, properties = {}) => ({Name: id, ...(Object.keys(properties).length ? {Properties: Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, String(v)]))} : {})});
    const terrain = y => y === -64 ? 'minecraft:bedrock' : y < 61 ? 'minecraft:stone' : y < 63 ? 'minecraft:dirt' : y === 63 ? 'minecraft:grass_block' : 'minecraft:air';
    const chunkNbt = chunk => {
      const sections = [];
      let topSection = 4;
      for (const b of chunk.placed.values()) topSection = Math.max(topSection, floor16(b.y));
      for (let sy = -4; sy <= topSection; sy++) {
        // A palette entry is a complete block state, not merely a block ID.
        // Reusing one entry per ID loses repeater directions, dust shapes and
        // independent lever/lamp states inside the same chunk section.
        const values = Array(4096);
        for (let ly = 0; ly < 16; ly++) values.fill(terrain(sy * 16 + ly), ly * 256, (ly + 1) * 256);
        const states = new Map();
        for (const b of chunk.placed.values()) if (Math.floor(b.y / 16) === sy) {
          const props = Object.fromEntries(Object.entries(b.properties || {}).sort(([a],[b]) => a.localeCompare(b)));
          const id = JSON.stringify([b.id, props]);
          values[((b.y & 15) << 8) | (local16(b.z) << 4) | local16(b.x)] = id;
          states.set(id, state(b.id, props));
        }
        const paletteIds = [...new Set(values)];
        const palette = paletteIds.map(id => states.get(id) || state(id));
        const paletteIndex = new Map(paletteIds.map((id,i) => [id,i]));
        const indices = values.map(v => paletteIndex.get(v));
        const blockStates = {palette: nlist(10, palette)};
        if (paletteIds.length > 1) blockStates.data = nlongArray(packedValues(indices, Math.max(4, Math.ceil(Math.log2(paletteIds.length)))));
        // Explicit light arrays keep prebuilt chunks bright before Minecraft's
        // lighting engine has a chance to relight them.
        const skyLight = new Array(2048).fill(255), blockLight = new Array(2048).fill(0);
        sections.push({Y: nbyte(sy), block_states: blockStates, biomes: {palette: nlist(8, ['minecraft:plains'])}, BlockLight: nbyteArray(blockLight), SkyLight: nbyteArray(skyLight)});
      }
      const heights = Array(256).fill(64 + 64);
      for (const b of chunk.placed.values()) { const i = (local16(b.z) << 4) | local16(b.x); heights[i] = Math.max(heights[i], b.y + 1 + 64); }
      const heightData = packedValues(heights, 9);
      return {DataVersion: nint(3465), xPos: nint(chunk.cx), zPos: nint(chunk.cz), yPos: nint(-4), Status: 'full', LastUpdate: nlong(0), InhabitedTime: nlong(0), isLightOn: nbyte(1), sections: nlist(10, sections), block_entities: nlist(10, []), Heightmaps: {MOTION_BLOCKING: nlongArray(heightData), WORLD_SURFACE: nlongArray(heightData)}, structures: {starts: {}, References: {}}};
    };
    const outputs = {};
    for (const [regionKey, regionChunks] of regionGroups) {
      const [rx, rz] = regionKey.split(',').map(Number), header = new Uint8Array(8192), view = new DataView(header.buffer), payloads = [];
      let sector = 2;
      for (const chunk of regionChunks) {
        const raw = nbtTyped(chunkNbt(chunk)), data = await compressed(raw), body = new Uint8Array(4 + 1 + data.length);
        new DataView(body.buffer).setUint32(0, data.length + 1, false); body[4] = 2; body.set(data, 5);
        const count = Math.ceil(body.length / 4096); if (count > 255) throw Error('红石结构区块压缩数据过大');
        const localX = ((chunk.cx % 32) + 32) % 32, localZ = ((chunk.cz % 32) + 32) % 32, index = localX + localZ * 32;
        view.setUint8(index * 4, (sector >>> 16) & 255); view.setUint8(index * 4 + 1, (sector >>> 8) & 255); view.setUint8(index * 4 + 2, sector & 255); view.setUint8(index * 4 + 3, count);
        const padded = new Uint8Array(count * 4096); padded.set(body); payloads.push(padded); sector += count;
      }
      const file = new Uint8Array(sector * 4096); file.set(header); let offset = 8192; for (const payload of payloads) { file.set(payload, offset); offset += payload.length; }
      outputs['region/r.' + rx + '.' + rz + '.mca'] = file;
    }
    return outputs;
  }

  function dimensions() {
    const flat = {
      biome: 'minecraft:plains', features: false, lakes: false, structure_overrides: [],
      // The overworld starts at Y = -64. Leave air from Y = 64 upward.
      layers: [
        {block: 'minecraft:bedrock', height: 1},
        {block: 'minecraft:stone', height: 124},
        {block: 'minecraft:dirt', height: 2},
        {block: 'minecraft:grass_block', height: 1},
      ],
    };
    return {
      'minecraft:overworld': {
        type: 'minecraft:overworld', generator: {type: 'minecraft:flat', settings: flat},
      },
      'minecraft:the_nether': {
        type: 'minecraft:the_nether',
        generator: {type: 'minecraft:noise', settings: 'minecraft:nether',
          biome_source: {type: 'minecraft:multi_noise', preset: 'minecraft:nether'}},
      },
      'minecraft:the_end': {
        type: 'minecraft:the_end',
        generator: {type: 'minecraft:noise', settings: 'minecraft:end',
          biome_source: {type: 'minecraft:the_end'}},
      },
    };
  }

  async function world(files, {folder, name, spawnX, spawnZ, compress=false}) {
    if (typeof folder !== 'string' || !/^[A-Za-z0-9_-]+$/.test(folder) ||
        /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(folder))
      throw Error('无效的存档目录名');
    if (typeof name !== 'string' || !name.trim()) throw Error('请填写存档名称');
    if (![spawnX, spawnZ].every(n => Number.isInteger(n) && Math.abs(n) <= 29999984))
      throw Error('无效的出生点');
    if (typeof CompressionStream === 'undefined') throw Error('请使用支持 gzip 压缩的新版浏览器');
    const data = {
      DataVersion: 3465, version: 19133, LevelName: name, LastPlayed: BigInt(Date.now()),
      Version: {Id: 3465, Name: '1.20.1', Series: 'main', Snapshot: false},
      GameType: 1, Difficulty: 0, hardcore: false, allowCommands: true, initialized: true,
      SpawnX: spawnX, SpawnY: 64, SpawnZ: spawnZ, SpawnAngle: 0,
      Time: 6000n, DayTime: 6000n, DragonFight: {},
      GameRules: {spawnRadius: '0', doMobSpawning: 'false', doDaylightCycle: 'false', doWeatherCycle: 'false'},
      DataPacks: {Enabled: ['vanilla', 'file/redstone_lab'], Disabled: []},
      enabled_features: ['minecraft:vanilla'],
      WorldGenSettings: {seed: 0n, generate_features: false, bonus_chest: false, dimensions: dimensions()},
    };
    const stream = new Blob([nbt({Data: data})]).stream().pipeThrough(new CompressionStream('gzip'));
    const level = new Uint8Array(await new Response(stream).arrayBuffer());
    const entries = {[folder + '/level.dat']: level};
    for (const [path, content] of Object.entries(files))
      entries[folder + '/datapacks/redstone_lab/' + path] = content;
    const manifestText = files['redstone-physical-manifest.json'];
    if (manifestText) {
      const manifest = JSON.parse(typeof manifestText === 'string' ? manifestText : new TextDecoder().decode(manifestText));
      for (const [path, content] of Object.entries(await physicalRegions(manifest, spawnX, spawnZ)))
        entries[folder + '/' + path] = content;
    }
    return compress ? compactZip(entries) : zip(entries);
  }

  return {zip, compactZip, world, crc32, openAssets, readProject};
})();

if (typeof module !== 'undefined') module.exports = MinecraftArchive;
