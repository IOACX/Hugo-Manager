import { articleTimeZone, dateFromPicker, datePickerValue, localTimestamp } from '../date-time.ts';
import { useI18n } from './i18n.ts';

export function PostTime({ field, value, disabled, onChange, onError }: {
  field: 'date' | 'lastmod';
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onError: (message: string) => void;
}) {
  const { tr } = useI18n();
  const optional = field === 'lastmod';
  const id = 'post-' + field;
  const zoneId = optional ? 'lastmod-time-zone' : 'article-time-zone';
  const label = optional ? tr('更新时间', 'Last Updated') : tr('发布时间', 'Publish Date');
  const pickerValue = datePickerValue(value);

  return <div className="property-group">
    {optional ? <label className="checkbox inspector-draft-toggle">
      <input type="checkbox" checked={!!value} disabled={disabled}
        onChange={event => onChange(event.target.checked ? localTimestamp() : '')} />
      <span>{tr('设置更新时间', 'Set last updated time')}</span>
    </label> : <label htmlFor={id}>{label}</label>}
    {(!optional || value) && <>
      <div className="inspector-date-row">
        <input id={id} type="datetime-local" step="1" aria-label={label} aria-describedby={zoneId}
          disabled={disabled} value={pickerValue} onChange={event => {
            const input = event.target.value;
            if (optional && !input) return;
            const date = dateFromPicker(input);
            if (input && !date) {
              onError(tr('该时间在当前系统时区无效，请选择其他时间。', 'Invalid time in current timezone. Please choose another.'));
              return;
            }
            onChange(date);
          }} />
        <button type="button" className="compact-secondary-btn" disabled={disabled}
          aria-label={optional ? tr('将更新时间设为此刻', 'Set last updated time to now') : tr('将发布时间设为此刻', 'Set publish date to now')}
          onClick={() => onChange(localTimestamp())}>{tr('此刻', 'Now')}</button>
      </div>
      <small id={zoneId} className="muted">{articleTimeZone(value)}</small>
      {value && !pickerValue && <small className="muted">{tr('原日期：', 'Original date: ')}{value}</small>}
    </>}
  </div>;
}
