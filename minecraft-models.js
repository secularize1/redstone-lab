// Render only the wall lever and lamp variants used by the exported panel.
// Models and textures stay in the current page and never enter either ZIP.
const MinecraftModels = (() => {
  const size = 160;
  const invalid = () => { throw Error('模型与 Java 1.20.1 不兼容，请选择原版客户端 JAR。'); };
  const local = id => id.replace(/^minecraft:/, '');

  // Top left, top right, bottom left of each face in model space.
  // Bits select the upper X, Y and Z coordinates of a cuboid respectively.
  const corners = {
    north: [6, 2, 4], east: [7, 6, 5], south: [3, 7, 1],
    west: [2, 3, 0], up: [2, 6, 3], down: [1, 5, 0],
  };

  function rotateX([x, y, z], degrees, [, oy, oz]) {
    const r = degrees * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    return [x, oy + c * (y - oy) - s * (z - oz), oz + s * (y - oy) + c * (z - oz)];
  }

  // Orthographic view from the north-east, slightly above the panel.
  function project([x, y, z]) {
    const yaw = 0.62, pitch = 0.34;
    const depth = x * Math.sin(yaw) - z * Math.cos(yaw);
    return [-x * Math.cos(yaw) - z * Math.sin(yaw),
      depth * Math.sin(pitch) - y * Math.cos(pitch),
      depth * Math.cos(pitch) + y * Math.sin(pitch)];
  }

  function geometry(elements, variant) {
    if (!Array.isArray(elements) || !elements.length || elements.length > 16 || variant.y) invalid();
    const faces = [];
    for (const {from, to, rotation, faces: sides} of elements) {
      if (rotation && (rotation.axis !== 'x' || rotation.rescale)) invalid();
      const vertices = Array.from({length: 8}, (_, i) => {
        let point = [4, 2, 1].map((bit, axis) => (i & bit ? to : from)[axis]);
        if (rotation) point = rotateX(point, rotation.angle, rotation.origin);
        return project(rotateX(point, -(variant.x || 0), [8, 8, 8]));
      });
      const depth = (vertices[0][2] + vertices[7][2]) / 2;
      for (const [side, face] of Object.entries(sides)) {
        if (!Object.hasOwn(corners, side) || face.rotation) invalid();
        const [a, b, c] = corners[side].map(i => vertices[i]);
        const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - a[0], c[1] - a[1]];
        if (u[0] * v[1] <= u[1] * v[0]) continue;
        faces.push({a, u, v, depth, face});
      }
    }
    return faces.sort((a, b) => a.depth - b.depth);
  }

  async function render(model, variant, texture) {
    const faces = geometry(model.elements, variant);
    const bounds = [0, 1].map(axis => {
      const coords = faces.flatMap(({a, u, v}) =>
        [0, u[axis], v[axis], u[axis] + v[axis]].map(delta => a[axis] + delta));
      return [Math.min(...coords), Math.max(...coords)];
    });
    const scale = (size - 8) / Math.max(...bounds.map(([lo, hi]) => hi - lo));
    if (!Number.isFinite(scale) || scale <= 0) invalid();
    const [dx, dy] = bounds.map(([lo, hi]) => (size - (hi + lo) * scale) / 2);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    for (const {a, u, v, face} of faces) {
      let id = face.texture;
      for (let i = 0; id.startsWith('#'); i++) {
        if (i >= 8 || !Object.hasOwn(model.textures, id.slice(1))) invalid();
        id = model.textures[id.slice(1)];
      }
      const bitmap = await texture(local(id));
      const [x, y, right, bottom] = face.uv || [0, 0, 16, 16];
      const unit = bitmap.width / 16;
      ctx.setTransform(u[0] * scale, u[1] * scale, v[0] * scale, v[1] * scale,
        dx + a[0] * scale, dy + a[1] * scale);
      ctx.drawImage(bitmap, x * unit, y * unit, (right - x) * unit, (bottom - y) * unit, 0, 0, 1, 1);
      // Shade faces according to their projected normal, keeping the pixel texture intact.
      const area = u[0] * v[1] - u[1] * v[0];
      const shade = Math.max(0, 0.32 - 0.45 * area / (Math.hypot(...u) * Math.hypot(...v)));
      ctx.fillStyle = 'rgba(0,0,0,' + shade + ')';
      ctx.fillRect(0, 0, 1, 1);
    }
    return canvas;
  }

  async function load(file) {
    const read = await MinecraftArchive.openAssets(file);
    const json = async path => JSON.parse(new TextDecoder().decode(await read('assets/minecraft/' + path + '.json')));
    const bitmaps = new Map();
    async function texture(id) {
      if (bitmaps.has(id)) return bitmaps.get(id);
      const bytes = await read('assets/minecraft/textures/' + id + '.png');
      const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
      if (bytes.length < 24 || header.getUint32(0) !== 0x89504e47 ||
          header.getUint32(16) > 512 || header.getUint32(20) > 512 || bitmaps.size >= 12) invalid();
      const image = await createImageBitmap(new Blob([bytes], {type: 'image/png'}));
      bitmaps.set(id, image);
      return image;
    }
    const icons = {INPUT: [], OUTPUT: []};
    try {
      for (const [type, block] of [['INPUT', 'lever'], ['OUTPUT', 'redstone_lamp']]) {
        const {variants} = await json('blockstates/' + block);
        for (const value of [false, true]) {
          const key = (type === 'INPUT' ? 'face=wall,facing=north,powered=' : 'lit=') + value;
          const variant = variants[key];
          if (!variant?.model) invalid();
          const model = {textures: Object.create(null)};
          let next = variant.model;
          for (let i = 0; next && !model.elements; i++) {
            if (i >= 8) invalid();
            const part = await json('models/' + local(next));
            model.textures = {...part.textures, ...model.textures};
            model.elements = part.elements;
            next = part.parent;
          }
          icons[type].push(await render(model, variant, texture));
        }
      }
    } finally {
      for (const bitmap of bitmaps.values()) bitmap.close();
    }
    return (type, value) => {
      const source = icons[type][value];
      const canvas = source.cloneNode();
      canvas.setAttribute('aria-hidden', 'true');
      canvas.getContext('2d').drawImage(source, 0, 0);
      return canvas;
    };
  }

  return {load};
})();
