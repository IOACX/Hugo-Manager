// Keep APNG and AVIF sequences intact. Canvas only encodes a single frame.
function animated(bytes: Uint8Array, type: string) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (type === 'image/png') {
    for (let offset = 8; offset + 12 <= view.byteLength; offset += 12 + view.getUint32(offset)) {
      const chunk = tag(offset + 4);
      if (chunk === 'acTL') return true;
      if (chunk === 'IDAT') return false;
    }
  }
  if (type === 'image/avif') {
    const end = Math.min(view.getUint32(0), view.byteLength);
    for (let offset = 16; offset + 4 <= end; offset += 4) {
      if (tag(offset) === 'avis') return true;
    }
  }
  return false;
}

// Detect the content rather than relying on the filename of a pasted image.
export async function localWebP(bytes: Uint8Array, errorMessage: string): Promise<Uint8Array> {
  const signature = String.fromCharCode(...bytes.subarray(0, 12));
  const type = signature.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png'
    : signature.startsWith('\xff\xd8\xff') ? 'image/jpeg'
    : signature.slice(4) === 'ftypavif' ? 'image/avif' : '';
  if (!type || animated(bytes, type)) return bytes;

  try {
    const data = new Uint8Array(bytes);
    const image = await createImageBitmap(new Blob([data], { type }));
    try {
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error();
      context.drawImage(image, 0, 0);
      const result = await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 });
      if (result.type !== 'image/webp' || !result.size) throw new Error();
      return new Uint8Array(await result.arrayBuffer());
    } finally {
      image.close();
    }
  } catch {
    throw new Error(errorMessage);
  }
}
