import React from 'react';import {createRoot} from 'react-dom/client';import {FluentProvider,webDarkTheme} from '@fluentui/react-components';import {SessionList} from '../../src/features/sessions/SessionList';import {useSessionStore} from '../../src/stores/useSessionStore';import {useSettingsStore} from '../../src/stores/useSettingsStore';import '../../src/styles.css';import '../../src/motion.css';
const fixture = window as Window & {
  __TAURI_INTERNALS__?: unknown;
  sessionCalls: { command: string; args?: { key?: string; value?: string } }[];
};
fixture.sessionCalls = [];
fixture.__TAURI_INTERNALS__ = {
  invoke: async (command: string, args?: { key?: string; value?: string }) => {
    fixture.sessionCalls.push({ command, args });
    return null;
  },
};
document.documentElement.dataset.motion = 'full';
useSessionStore.setState({
  folders: ['本机', '其他'],
  sessions: Array.from({ length: 6 }, (_, index) => ({
    id: String(index),
    name: '演示会话 ' + index,
    engine: 'mysql',
    host: 'localhost',
    port: 3306,
    groupName: '本机',
    readOnly: false,
    username: '',
    database: '',
    hasPassword: false,
    createdAt: '',
    updatedAt: '',
  })),
  activeSessionId: '1',
  statuses: { '0': { sessionId: '0', connected: true, serverVersion: '8.4' } },
});
useSettingsStore.setState({ collapsedFolders: ['本机'] });
createRoot(document.getElementById('root')!).render(
  <FluentProvider theme={webDarkTheme}>
    <div id="session-test-panel" style={{ width: 300, height: 650, display: 'flex' }}>
      <SessionList onNew={() => {}} onEdit={() => {}} onCopy={() => {}} toolbarTarget={null} />
    </div>
  </FluentProvider>,
);
