import { useRef, useState } from 'react';
import { useI18n } from './i18n.ts';

export function SiteIcon({ saved, pending, disabled, change }: {
  saved?: string; pending?: string; disabled: boolean; change: (value?: string) => void;
}) {
  const { tr } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  async function load(file: File) {
    setError('');
    setLoading(true);
    try {
      if (file.size > 8 * 1024 * 1024 || !/\.(png|jpe?g|webp|ico)$/i.test(file.name)) throw new Error();
      const image = new Image();
      const reader = new FileReader();
      const src = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      image.src = src;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 128;
      const scale = 128 / Math.max(image.width, image.height);
      const w = image.width * scale, h = image.height * scale;
      canvas.getContext('2d')!.drawImage(image, (128 - w) / 2, (128 - h) / 2, w, h);
      change(canvas.toDataURL('image/png'));
    } catch {
      setError(tr('请选择 8 MB 以内的 PNG、JPG、WebP 或 ICO 图片。', 'Choose a valid PNG, JPG, WebP or ICO up to 8 MB.'));
    } finally { setLoading(false); }
  }
  return <div className="site-icon">
    <div className="sync-options">
      <strong>{tr('站点图标', 'Site icon')}</strong>
      {(pending || saved) && <img width="40" height="40" src={pending || saved} alt={tr('站点图标预览', 'Site icon preview')} />}
      <input type="file" hidden accept=".png,.jpg,.jpeg,.webp,.ico" ref={input} onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) void load(file);
      }} />
      <button type="button" disabled={disabled || loading} onClick={() => input.current?.click()}>{tr('选择图标', 'Choose icon')}</button>
      {pending && <button type="button" disabled={disabled || loading} onClick={() => change()}>{tr('撤销选择', 'Undo selection')}</button>}
    </div>
    <small className="muted">{tr('保存后替换 static/favicon.ico。使用自定义图标路径的主题需另行指定该文件。', 'Saving replaces static/favicon.ico. Themes with custom icon paths must point to this file.')}</small>
    {error && <p className="error-text" role="alert">{error}</p>}
  </div>;
}
