import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// CRC32 表用于 PNG chunk 校验
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16)
  ];
}

function blend(dst, src, a) {
  const inv = 1 - a;
  dst[0] = dst[0] * inv + src[0] * a;
  dst[1] = dst[1] * inv + src[1] * a;
  dst[2] = dst[2] * inv + src[2] * a;
}

function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;

  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;

  const invDenom = 1 / (dot00 * dot11 - dot01 * dot01);
  const u = (dot11 * dot02 - dot01 * dot12) * invDenom;
  const v = (dot00 * dot12 - dot01 * dot02) * invDenom;
  return u >= 0 && v >= 0 && u + v <= 1;
}

const SEG_COLORS = [
  '#FF6B4A',
  '#FBBF24',
  '#10B981',
  '#3B82F6',
  '#8B5CF6',
  '#EC4899',
  '#06B6D4',
  '#F97316'
].map(hexToRgb);

const SIZE = 512;
const cx = SIZE / 2;
const cy = SIZE / 2 + 8;
const outerRimR = 198;
const wheelR = 176;
const hubOuterR = 48;
const hubInnerR = 38;

const bgTop = hexToRgb('#FFF8EE');
const bgBot = hexToRgb('#F6E9D8');
const rimLight = hexToRgb('#FFFDF9');
const rimDark = hexToRgb('#E2D1BC');
const hubStart = hexToRgb('#FF6B4A');
const hubEnd = hexToRgb('#FF944D');
const white = [255, 255, 255];
const ptrColor = hexToRgb('#FF4D4F');

const TWO_PI = Math.PI * 2;
const rgba = Buffer.alloc(SIZE * SIZE * 4);

// 2x2 超采样抗锯齿绘制 512x512 决策转盘图标
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    let rAcc = 0;
    let gAcc = 0;
    let bAcc = 0;

    for (let sy = 0; sy < 2; sy++) {
      for (let sx = 0; sx < 2; sx++) {
        const px = x + (sx + 0.5) * 0.5;
        const py = y + (sy + 0.5) * 0.5;
        const ty = py / SIZE;

        // 温暖米白渐变底色（不透明 PNG，适配鸿蒙桌面圆角蒙版）
        const c = [
          bgTop[0] * (1 - ty) + bgBot[0] * ty,
          bgTop[1] * (1 - ty) + bgBot[1] * ty,
          bgTop[2] * (1 - ty) + bgBot[2] * ty
        ];

        const dx = px - cx;
        const dy = py - cy;
        const dist = Math.hypot(dx, dy);

        // 转盘投影
        const shDist = Math.hypot(dx, dy - 12);
        if (shDist < outerRimR + 24) {
          const t = Math.max(0, 1 - Math.max(0, shDist - outerRimR + 6) / 28);
          blend(c, [120, 78, 46], 0.16 * t * t);
        }

        // 外框珐琅圈
        if (dist <= outerRimR) {
          const rt = clamp01((px - (cx - outerRimR) + (py - (cy - outerRimR))) / (outerRimR * 4));
          const rim = [
            rimLight[0] * (1 - rt) + rimDark[0] * rt,
            rimLight[1] * (1 - rt) + rimDark[1] * rt,
            rimLight[2] * (1 - rt) + rimDark[2] * rt
          ];
          c[0] = rim[0];
          c[1] = rim[1];
          c[2] = rim[2];
        }

        // 8 彩扇区
        if (dist <= wheelR) {
          let angle = Math.atan2(dy, dx) + Math.PI / 2;
          if (angle < 0) angle += TWO_PI;
          const idx = Math.floor((angle / TWO_PI) * 8) % 8;
          const seg = SEG_COLORS[idx];

          // 柔和径向高光
          const radial = dist / wheelR;
          const lift = (1 - radial) * 0.16;
          const shade = radial * radial * 0.1;
          c[0] = clampByte(seg[0] * (1 - shade) + 255 * lift);
          c[1] = clampByte(seg[1] * (1 - shade) + 255 * lift);
          c[2] = clampByte(seg[2] * (1 - shade) + 255 * lift);

          // 白色扇区分隔线
          const segAngle = TWO_PI / 8;
          const mod = angle % segAngle;
          const edgeDist = Math.min(mod, segAngle - mod) * dist;
          if (edgeDist < 2.2) {
            blend(c, white, 0.9);
          }
        }

        // 外框 16 颗小灯珠
        if (dist >= wheelR + 1 && dist <= outerRimR - 1) {
          const ringR = (wheelR + outerRimR) * 0.5;
          for (let i = 0; i < 16; i++) {
            const a = (i / 16) * TWO_PI - Math.PI / 2;
            const bx = cx + Math.cos(a) * ringR;
            const by = cy + Math.sin(a) * ringR;
            if (Math.hypot(px - bx, py - by) <= 4.4) {
              const lit = i % 2 === 0;
              blend(c, lit ? [255, 198, 72] : [208, 184, 156], 0.95);
              break;
            }
          }
        }

        // 中心按钮白边与珊瑚橙渐变
        if (dist <= hubOuterR) {
          blend(c, [90, 50, 30], 0.18);
          if (dist <= hubOuterR) {
            c[0] = 255;
            c[1] = 255;
            c[2] = 255;
          }
          if (dist <= hubInnerR) {
            const ht = clamp01((dx + dy + hubInnerR * 2) / (hubInnerR * 4));
            c[0] = hubStart[0] * (1 - ht) + hubEnd[0] * ht;
            c[1] = hubStart[1] * (1 - ht) + hubEnd[1] * ht;
            c[2] = hubStart[2] * (1 - ht) + hubEnd[2] * ht;
          }
        }

        // 顶部红色弹性指针（含白描边）
        const tipX = cx;
        const tipY = cy - wheelR + 40;
        const pTopY = cy - outerRimR - 22;
        const halfW = 28;
        if (pointInTriangle(px, py, tipX - halfW - 4, pTopY - 4, tipX + halfW + 4, pTopY - 4, tipX, tipY + 6)) {
          c[0] = 255;
          c[1] = 255;
          c[2] = 255;
        }
        if (pointInTriangle(px, py, tipX - halfW, pTopY, tipX + halfW, pTopY, tipX, tipY)) {
          c[0] = ptrColor[0];
          c[1] = ptrColor[1];
          c[2] = ptrColor[2];
        }
        if (Math.hypot(px - cx, py - (pTopY + 8)) <= 9) {
          c[0] = 255;
          c[1] = 255;
          c[2] = 255;
        }

        rAcc += c[0];
        gAcc += c[1];
        bAcc += c[2];
      }
    }

    const off = (y * SIZE + x) * 4;
    rgba[off] = clampByte(rAcc * 0.25);
    rgba[off + 1] = clampByte(gAcc * 0.25);
    rgba[off + 2] = clampByte(bAcc * 0.25);
    rgba[off + 3] = 255;
  }
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

const png = encodePng(SIZE, SIZE, rgba);
const targets = [
  'apps/decision-wheel/icon.png',
  'hap-template/AppScope/resources/base/media/app_icon.png',
  'hap-template/entry/src/main/resources/base/media/icon.png',
  'hap-template/entry/src/main/resources/base/media/startIcon.png'
];

for (const rel of targets) {
  const full = path.join(rootDir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, png);
  console.log(`Generated ${rel} (${png.length} bytes)`);
}
