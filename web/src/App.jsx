import { useEffect } from 'react';
import { ConfigProvider, theme } from 'antd';
import Panel from './Panel.jsx';
import useMonitor from './useMonitor.js';

export default function App() {
  const isFloat = new URLSearchParams(window.location.search).has('float');
  const snap = useMonitor();

  useEffect(() => {
    if (isFloat) document.body.classList.add('float-mode');
    else document.body.classList.remove('float-mode');
  }, [isFloat]);

  return (
    <ConfigProvider
      theme={{
        algorithm: theme.darkAlgorithm,
        token: {
          colorPrimary: '#38bdf8',
          colorBgBase: '#0d1e26',
          colorText: '#e2e8f0',
          colorTextSecondary: '#7c93a8',
          colorBorder: 'rgba(125, 211, 252, 0.16)',
          colorBgContainer: 'rgba(255, 255, 255, 0.05)',
          borderRadius: 8,
          fontFamily: '"PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif',
        },
      }}
    >
      <Panel snap={snap} isFloat={isFloat} />
    </ConfigProvider>
  );
}
