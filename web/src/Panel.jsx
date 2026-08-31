import { useEffect, useRef, useState } from 'react';
import { Button, Progress, Statistic, Tag, Tooltip, Typography } from 'antd';
import { CloseOutlined, MinusOutlined } from '@ant-design/icons';
import { fmt, fmtBalance, fmtCost, fmtTime } from './format.js';

const { Text } = Typography;
const EDGE_MARGIN = 24;

function pctParts(parts) {
  const total = parts.reduce((a, b) => a + b, 0);
  return total > 0 ? parts.map((p) => (p / total) * 100) : [0, 0, 0];
}

function BarRow({ inPct, rsPct, outPct }) {
  const segs = [
    { pct: inPct, color: '#38bdf8' },
    { pct: rsPct, color: '#c084fc' },
    { pct: outPct, color: '#f59e0b' },
  ];
  return (
    <div className="bar-row">
      {segs.map((s, i) => (
        <Progress
          key={i}
          percent={100}
          showInfo={false}
          strokeColor={s.color}
          trailColor="transparent"
          size={{ height: 7 }}
          style={{ width: s.pct + '%' }}
        />
      ))}
    </div>
  );
}

function ChipStat({ title, value, show, color }) {
  return (
    <div className="chip">
      <Statistic
        title={title}
        value={show ? value : 0}
        formatter={(v) => (show ? fmt(v) : '--')}
        valueStyle={{ color }}
      />
    </div>
  );
}

export default function Panel({ snap, isFloat }) {
  const panelRef = useRef(null);
  const dragRef = useRef(null);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('dsm-collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [hidden, setHidden] = useState(false);
  const [pos, setPos] = useState(null);

  // ---------- 交互 ----------
  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem('dsm-collapsed', next ? '1' : '0');
    } catch {
      /* ignore */
    }
  };

  const handleClose = () => {
    if (isFloat && window.close) window.close();
    else setHidden(true);
  };

  const clampPos = (x, y) => {
    const el = panelRef.current;
    const w = el ? el.offsetWidth : 440;
    const h = el ? el.offsetHeight : 520;
    return {
      x: Math.min(Math.max(x, EDGE_MARGIN), Math.max(EDGE_MARGIN, window.innerWidth - w - EDGE_MARGIN)),
      y: Math.min(Math.max(y, EDGE_MARGIN), Math.max(EDGE_MARGIN, window.innerHeight - h - EDGE_MARGIN)),
    };
  };

  // 浏览器模式拖拽
  useEffect(() => {
    if (isFloat) return;
    const onMove = (e) => {
      if (!dragRef.current) return;
      setPos(clampPos(e.clientX - dragRef.current.dx, e.clientY - dragRef.current.dy));
    };
    const onUp = () => {
      dragRef.current = null;
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    return () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
  });

  // 浏览器模式:恢复/保存位置,窗口尺寸变化时拉回可视区
  useEffect(() => {
    if (isFloat) return;
    try {
      const saved = JSON.parse(localStorage.getItem('dsm-pos'));
      if (saved) setPos(saved);
    } catch {
      /* ignore */
    }
  }, [isFloat]);

  useEffect(() => {
    if (isFloat || !pos) return;
    const onResize = () => setPos(clampPos(pos.x, pos.y));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  });

  useEffect(() => {
    if (isFloat || !pos) return;
    try {
      localStorage.setItem('dsm-pos', JSON.stringify(pos));
    } catch {
      /* ignore */
    }
  });

  // Electron 浮窗:面板尺寸变化(折叠/展开/数据填充)上报主进程贴合窗口
  useEffect(() => {
    if (!isFloat || !window.desktop || typeof window.desktop.resize !== 'function') return;
    const el = panelRef.current;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      window.desktop.resize(Math.ceil(r.width), Math.ceil(r.height));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [isFloat]);

  // ---------- 数据 ----------
  const b = (snap && snap.balance) || {};
  const act = snap ? snap.active : null;
  const today = snap ? snap.today : null;
  const bInfo = b.infos && b.infos[0] ? b.infos[0] : null;

  let dotClass = 'wait';
  if (act) dotClass = 'live';
  else if (b.error) dotClass = 'err';

  let badgeText = '查询中…';
  let badgeClass = 'wait';
  if (b.error) {
    badgeText = '查询失败';
    badgeClass = 'no';
  } else if (bInfo) {
    badgeText = b.is_available ? '账户可用' : '账户不可用(余额不足)';
    badgeClass = b.is_available ? 'ok' : 'no';
  }

  const balanceSub = bInfo
    ? '赠送 ' + bInfo.granted_balance + ' · 充值 ' + bInfo.topped_up_balance + ' · ' + fmtTime(b.fetchedAt)
    : b.error
      ? b.error.slice(0, 40)
      : '等待余额数据…';

  const turn = act && act.turn;
  const turnHas = !!(turn && turn.input + turn.output > 0);
  const t = act ? act.totals : null;

  const panelStyle = {};
  if (!isFloat && pos) {
    panelStyle.left = pos.x + 'px';
    panelStyle.top = pos.y + 'px';
    panelStyle.right = 'auto';
  }

  if (hidden) return null;

  return (
    <div id="panel" ref={panelRef} className={collapsed ? 'collapsed' : ''} style={panelStyle}>
      {/* 头部:拖拽区 */}
      <div
        id="header"
        onMouseDown={(e) => {
          if (isFloat) return;
          if (e.target.closest('.hbtn')) return;
          const el = panelRef.current;
          dragRef.current = { dx: e.clientX - el.offsetLeft, dy: e.clientY - el.offsetTop };
        }}
      >
        <span className={'dot ' + dotClass} />
        <span className="title">AI 用量监控</span>
        <Tooltip title="折叠">
          <Button
            className="hbtn"
            type="text"
            size="small"
            icon={<MinusOutlined />}
            onClick={toggleCollapsed}
          />
        </Tooltip>
        <Tooltip title="关闭">
          <Button className="hbtn" type="text" size="small" icon={<CloseOutlined />} onClick={handleClose} />
        </Tooltip>
      </div>

      {/* 折叠态:一行余额摘要 */}
      <div id="miniSummary">
        <span>
          余额 <b className="mini-balance">{fmtBalance(bInfo)}</b>
        </span>
        <span>
          今日 <b>{today ? fmt(today.input + today.output) + ' tok' : '--'}</b>
        </span>
      </div>

      <div id="body">
        {/* 余额 hero */}
        <div className="balance-hero">
          <div className="left">
            <span className="label">DeepSeek 余额</span>
            <Statistic
              className="balance-total"
              value={bInfo ? Number(bInfo.total_balance) : 0}
              prefix={bInfo ? (bInfo.currency === 'CNY' ? '¥ ' : bInfo.currency + ' ') : ''}
              formatter={(v) => (bInfo ? Number(v).toFixed(2) : '--')}
            />
            <span className="sub">{balanceSub}</span>
          </div>
          <Tag className={'balance-badge ' + badgeClass}>{badgeText}</Tag>
        </div>

        {/* 本次任务 */}
        <div className="card">
          <div className="card-head">
            <span className="t">本次任务</span>
            <span className="sub">{turnHas ? '始于 ' + fmtTime(turn.startAt) : act ? '暂无进行中任务' : '--'}</span>
          </div>
          <div className="chips">
            <ChipStat title="输入 tokens" value={turn ? turn.input : 0} show={turnHas} color="#7dd3fc" />
            <ChipStat title="输出 tokens" value={turn ? turn.output : 0} show={turnHas} color="#fbbf24" />
          </div>
          <BarRow
            inPct={pctParts(turnHas ? [turn.input, turn.reasoning, turn.output] : [0, 0, 0])[0]}
            rsPct={pctParts(turnHas ? [turn.input, turn.reasoning, turn.output] : [0, 0, 0])[1]}
            outPct={pctParts(turnHas ? [turn.input, turn.reasoning, turn.output] : [0, 0, 0])[2]}
          />
          <div className="meta-line">
            <span>
              思考 <b>{turnHas ? fmt(turn.reasoning) : '--'}</b>
            </span>
            <span>
              缓存命中 <b>{turnHas ? fmt(turn.cache) : '--'}</b>
            </span>
          </div>
        </div>

        {/* 今日累计 */}
        <div className="card">
          <div className="card-head">
            <span className="t">今日累计</span>
            <span className="sub">
              估算费用 <b className="amber">{today ? fmtCost(today.costCNY) : '--'}</b>
            </span>
          </div>
          <div className="chips">
            <ChipStat title="输入 tokens" value={today ? today.input : 0} show={!!today} color="#7dd3fc" />
            <ChipStat title="输出 tokens" value={today ? today.output : 0} show={!!today} color="#fbbf24" />
          </div>
          <div className="provider-line">
            {(snap && snap.providers || []).map((p) => (
              <span key={p.id} className={'provider-item provider-' + p.id}>
                <i className="pdot" />
                {p.label} {p.today ? fmt(p.today.input + p.today.output) + ' tok' : '--'}
              </span>
            ))}
          </div>
          <div className="meta-line">
            <span>
              消息 <b>{today ? fmt(today.messages) : '--'}</b> 条
            </span>
            <span>
              速率 <b>{snap && snap.ratePerMin ? '~' + fmt(snap.ratePerMin) + ' tok/min' : '--'}</b>
            </span>
          </div>
        </div>

        {/* 会话总计 */}
        <div className="card">
          <div className="card-head">
            <span className="t">会话总计</span>
            <span className="sub">
              估算费用 <b className="amber">{t ? fmtCost(act.costCNY) : '--'}</b>
            </span>
          </div>
          <div className="chips">
            <ChipStat title="输入 tokens" value={t ? t.input : 0} show={!!t} color="#7dd3fc" />
            <ChipStat title="输出 tokens" value={t ? t.output : 0} show={!!t} color="#fbbf24" />
          </div>
          <BarRow
            inPct={pctParts(t ? [t.input, t.reasoning, t.output] : [0, 0, 0])[0]}
            rsPct={pctParts(t ? [t.input, t.reasoning, t.output] : [0, 0, 0])[1]}
            outPct={pctParts(t ? [t.input, t.reasoning, t.output] : [0, 0, 0])[2]}
          />
          <div className="meta-line">
            <span>
              思考 <b>{t ? fmt(t.reasoning) : '--'}</b>
            </span>
            <span>
              缓存命中 <b>{t ? fmt(t.cacheRead) : '--'}</b>
            </span>
          </div>
        </div>

        <div className="hint">
          {act ? (
            <Text>
              会话 <Text strong>{act.workspace}</Text> · {act.providerLabel} · {fmtTime(t.lastActivity)} · {act.model || snap.model}
            </Text>
          ) : (
            '等待任务…'
          )}
        </div>
      </div>
    </div>
  );
}
