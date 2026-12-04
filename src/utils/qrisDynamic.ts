import jsQR from 'jsqr';
import QRCode from 'qrcode';

export interface EmvTlvTag {
  tag: string;
  value: string;
}

export interface ParsedQrisInfo {
  rawPayload: string;
  tags: EmvTlvTag[];
  merchantName: string;
  merchantCity: string;
  isDynamic: boolean;
  existingAmount: number | null;
}

/**
 * CRC-16/CCITT-FALSE (EMVCo QRIS Standard: poly 0x1021, init 0xFFFF).
 */
export function computeEmvCrc16(payloadUpTo6304: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payloadUpTo6304.length; i++) {
    crc ^= (payloadUpTo6304.charCodeAt(i) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function parseEmvTlv(payload: string): EmvTlvTag[] | null {
  const clean = String(payload || '').trim();
  if (clean.length < 16) return null;

  const tags: EmvTlvTag[] = [];
  let cursor = 0;
  while (cursor < clean.length) {
    if (cursor + 4 > clean.length) return null;
    const tag = clean.slice(cursor, cursor + 2);
    const lenStr = clean.slice(cursor + 2, cursor + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lenStr)) return null;
    const len = Number(lenStr);
    const start = cursor + 4;
    const end = start + len;
    if (end > clean.length) return null;
    const value = clean.slice(start, end);
    tags.push({ tag, value });
    cursor = end;
  }
  return tags;
}

export function serializeEmvTlv(tags: EmvTlvTag[]): string {
  return tags
    .map(({ tag, value }) => {
      const len = String(value.length).padStart(2, '0');
      return `${tag}${len}${value}`;
    })
    .join('');
}

export function validateQrisPayload(payload: string): ParsedQrisInfo | null {
  const clean = String(payload || '').trim();
  const tags = parseEmvTlv(clean);
  if (!tags || tags.length < 4) return null;

  const tagMap = new Map(tags.map((t) => [t.tag, t.value]));
  if (tagMap.get('00') !== '01') return null;

  const crcTag = tags[tags.length - 1];
  if (!crcTag || crcTag.tag !== '63' || crcTag.value.length !== 4) return null;

  // Verify CRC checksum matches
  const withoutCrcValue = clean.slice(0, clean.length - 4);
  const expectedCrc = computeEmvCrc16(withoutCrcValue);
  if (expectedCrc !== crcTag.value.toUpperCase()) return null;

  const countryCode = (tagMap.get('58') || '').toUpperCase();
  const currency = tagMap.get('53') || '';
  const hasQrisMerchantAccount = tags.some(
    (t) => Number(t.tag) >= 26 && Number(t.tag) <= 51 && t.value.length > 0
  );
  if (countryCode !== 'ID' && currency !== '360' && !hasQrisMerchantAccount) {
    return null;
  }

  const rawAmt = tagMap.get('54');
  const parsedAmt = rawAmt && /^\d+(\.\d+)?$/.test(rawAmt) ? Number(rawAmt) : null;

  return {
    rawPayload: clean,
    tags,
    merchantName: (tagMap.get('59') || '').trim(),
    merchantCity: (tagMap.get('60') || '').trim(),
    isDynamic: tagMap.get('01') === '12',
    existingAmount: parsedAmt !== null && Number.isFinite(parsedAmt) ? parsedAmt : null,
  };
}

/**
 * Mengubah string QRIS statis (EMVCo TLV) menjadi QRIS dinamis dengan nominal terkunci (Rp).
 * - Tag 01 -> "12" (Dynamic QR)
 * - Tag 53 -> dipastikan "360" (IDR) bila belum ada
 * - Tag 54 -> nominal rupiah bulat (tanpa desimal, sesuai standar QRIS IDR)
 * - Tag 63 -> dihitung ulang CRC-16/CCITT-FALSE
 */
export function buildDynamicQrisPayload(
  staticOrBasePayload: string,
  amountIdr: number
): string | null {
  const parsed = validateQrisPayload(staticOrBasePayload);
  if (!parsed) return null;

  const roundedAmount = Math.round(Number(amountIdr) || 0);
  if (roundedAmount <= 0) {
    return parsed.rawPayload;
  }

  const amountStr = String(roundedAmount);
  const baseTags = parsed.tags.filter((t) => t.tag !== '63' && t.tag !== '54');

  const nextTags: EmvTlvTag[] = [];
  let hasTag01 = false;
  let hasTag53 = false;
  let inserted54 = false;

  for (const item of baseTags) {
    if (item.tag === '01') {
      hasTag01 = true;
      nextTags.push({ tag: '01', value: '12' });
      continue;
    }
    if (item.tag === '53') {
      hasTag53 = true;
    }
    if (!inserted54 && Number(item.tag) > 54) {
      if (!hasTag53) {
        nextTags.push({ tag: '53', value: '360' });
        hasTag53 = true;
      }
      nextTags.push({ tag: '54', value: amountStr });
      inserted54 = true;
    }
    nextTags.push(item);
  }

  if (!hasTag01) {
    nextTags.splice(1, 0, { tag: '01', value: '12' });
  }
  if (!hasTag53) {
    const idx54 = nextTags.findIndex((t) => t.tag === '54');
    const currencyTag = { tag: '53', value: '360' };
    if (idx54 >= 0) nextTags.splice(idx54, 0, currencyTag);
    else nextTags.push(currencyTag);
  }
  if (!inserted54) {
    nextTags.push({ tag: '54', value: amountStr });
  }

  const body = serializeEmvTlv(nextTags) + '6304';
  const crc = computeEmvCrc16(body);
  return body + crc;
}

function tryJsQrOnCanvas(
  canvas: HTMLCanvasElement,
  highContrastPass = false
): ParsedQrisInfo | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width <= 0 || canvas.height <= 0) return null;

  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const direct = jsQR(imgData.data, imgData.width, imgData.height, {
    inversionAttempts: 'attemptBoth',
  });
  if (direct?.data) {
    const valid = validateQrisPayload(direct.data);
    if (valid) return valid;
  }

  if (highContrastPass) {
    const buf = new Uint8ClampedArray(imgData.data);
    for (let i = 0; i < buf.length; i += 4) {
      const lum = buf[i] * 0.299 + buf[i + 1] * 0.587 + buf[i + 2] * 0.114;
      const bw = lum < 135 ? 0 : 255;
      buf[i] = bw;
      buf[i + 1] = bw;
      buf[i + 2] = bw;
      buf[i + 3] = 255;
    }
    const hc = jsQR(buf, imgData.width, imgData.height, {
      inversionAttempts: 'attemptBoth',
    });
    if (hc?.data) {
      const valid = validateQrisPayload(hc.data);
      if (valid) return valid;
    }
  }

  return null;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar QRIS.'));
    img.src = src;
  });
}

/**
 * Membaca payload EMVCo QRIS dari data URL / URL gambar (mendukung QR murni maupun poster QRIS).
 */
export async function decodeQrisFromImageSource(src: string): Promise<ParsedQrisInfo | null> {
  const cleanSrc = String(src || '').trim();
  if (!cleanSrc || typeof document === 'undefined') return null;

  let img: HTMLImageElement;
  try {
    img = await loadHtmlImage(cleanSrc);
  } catch {
    return null;
  }

  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  if (!natW || !natH) return null;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  // Candidate crops [sxRatio, syRatio, swRatio, shRatio] — covers full QR & vertical QRIS posters
  const regions: Array<[number, number, number, number]> = [
    [0, 0, 1, 1],
    [0.1, 0.15, 0.8, 0.7],
    [0.15, 0.25, 0.7, 0.55],
    [0.08, 0.22, 0.84, 0.5],
    [0.08, 0.35, 0.84, 0.5],
  ];

  const scales = Math.max(natW, natH) < 520 ? [1, 2] : [1, 0.75];

  for (const scale of scales) {
    for (const [rx, ry, rw, rh] of regions) {
      const sx = Math.floor(natW * rx);
      const sy = Math.floor(natH * ry);
      const sw = Math.max(32, Math.floor(natW * rw));
      const sh = Math.max(32, Math.floor(natH * rh));

      canvas.width = Math.min(1400, Math.max(64, Math.round(sw * scale)));
      canvas.height = Math.min(1400, Math.max(64, Math.round(sh * scale)));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = scale < 1;
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

      const hit = tryJsQrOnCanvas(canvas, scale === scales[0] && rx === 0);
      if (hit) return hit;
    }
  }

  // Final high-contrast pass on center crop
  canvas.width = Math.min(1000, Math.max(400, Math.round(natW * 0.8)));
  canvas.height = Math.min(1000, Math.max(400, Math.round(natH * 0.7)));
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(
    img,
    Math.floor(natW * 0.1),
    Math.floor(natH * 0.15),
    Math.floor(natW * 0.8),
    Math.floor(natH * 0.7),
    0,
    0,
    canvas.width,
    canvas.height
  );
  return tryJsQrOnCanvas(canvas, true);
}

export async function renderQrisPayloadDataUrl(payload: string): Promise<string> {
  return QRCode.toDataURL(payload, {
    width: 512,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#000000',
      light: '#ffffff',
    },
  });
}

export interface GeneratedDynamicQrisResult {
  dataUrl: string;
  payload: string;
  merchantName: string;
  merchantCity: string;
  amount: number;
}

export async function generateDynamicQrisFromImage(
  staticImageSrc: string,
  amountIdr: number,
  preDecodedStaticPayload?: string
): Promise<GeneratedDynamicQrisResult | null> {
  const roundedAmount = Math.round(Number(amountIdr) || 0);
  if (roundedAmount <= 0) return null;

  let parsed = preDecodedStaticPayload ? validateQrisPayload(preDecodedStaticPayload) : null;
  if (!parsed && staticImageSrc) {
    parsed = await decodeQrisFromImageSource(staticImageSrc);
  }
  if (!parsed) return null;

  const dynamicPayload = buildDynamicQrisPayload(parsed.rawPayload, roundedAmount);
  if (!dynamicPayload) return null;

  const dataUrl = await renderQrisPayloadDataUrl(dynamicPayload);
  return {
    dataUrl,
    payload: dynamicPayload,
    merchantName: parsed.merchantName,
    merchantCity: parsed.merchantCity,
    amount: roundedAmount,
  };
}
