// 数字与金额格式化(与旧版 widget.html 保持一致)
export function fmt(n) {
  n = n || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
  return String(n);
}

export function fmtTime(t) {
  if (!t) return '--';
  return new Date(t).toLocaleTimeString('zh-CN', { hour12: false });
}

export function fmtBalance(info) {
  if (!info) return '--';
  return (info.currency === 'CNY' ? '¥ ' : info.currency + ' ') + info.total_balance;
}

export function fmtCost(c) {
  return '¥ ' + (c || 0).toFixed(2);
}
