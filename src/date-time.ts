const twoDigits = (value: number) => String(value).padStart(2, '0');

function dateForInput(date: Date) {
  return String(date.getFullYear()).padStart(4, '0') + '-' + twoDigits(date.getMonth() + 1) + '-' + twoDigits(date.getDate()) +
    'T' + twoDigits(date.getHours()) + ':' + twoDigits(date.getMinutes()) + ':' + twoDigits(date.getSeconds());
}

function parseArticleDate(value: string) {
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T00:00:00' : value);
}

function utcOffset(date: Date) {
  const minutes = -date.getTimezoneOffset();
  const magnitude = Math.abs(minutes);
  return (minutes < 0 ? '-' : '+') + twoDigits(Math.floor(magnitude / 60)) + ':' + twoDigits(magnitude % 60);
}

export function localTimestamp(date = new Date()) {
  return dateForInput(date) + utcOffset(date);
}

export function datePickerValue(value: string) {
  const date = parseArticleDate(value);
  return Number.isFinite(date.getTime()) ? dateForInput(date) : '';
}

export function dateFromPicker(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || dateForInput(date).slice(0, value.length) !== value) return '';
  return localTimestamp(date);
}

export function articleTimeZone(value: string) {
  const selected = parseArticleDate(value);
  const date = Number.isFinite(selected.getTime()) ? selected : new Date();
  return Intl.DateTimeFormat().resolvedOptions().timeZone + '（UTC' + utcOffset(date) + '）';
}
