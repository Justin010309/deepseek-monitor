import { useEffect, useRef, useState } from 'react';

// 订阅 /api/events(SSE),断线 2 秒后自动重连
export default function useMonitor() {
  const [snap, setSnap] = useState(null);
  const timerRef = useRef(null);

  useEffect(() => {
    let es = null;
    let closed = false;

    const connect = () => {
      es = new EventSource('/api/events');
      es.onmessage = (e) => {
        try {
          setSnap(JSON.parse(e.data));
        } catch {
          /* 忽略坏帧 */
        }
      };
      es.onerror = () => {
        if (es) es.close();
        if (!closed) timerRef.current = setTimeout(connect, 2000);
      };
    };
    connect();

    return () => {
      closed = true;
      clearTimeout(timerRef.current);
      if (es) es.close();
    };
  }, []);

  return snap;
}
