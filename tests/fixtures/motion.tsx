import React from 'react';import {createRoot} from 'react-dom/client';import {FluentProvider,Button,Spinner} from '@fluentui/react-components';import {useAppTheme} from '../../src/theme';import {useSettingsStore} from '../../src/stores/useSettingsStore';import {SettingsWorkspace} from '../../src/features/settings/SettingsWorkspace';import '../../src/styles.css';import '../../src/motion.css';import '../../src/app/task-center.css';
const w=window as any;w.store=useSettingsStore;w.saved={};w.__TAURI_INTERNALS__={invoke:async(c:string,a:any)=>{if(c==='settings_set'){w.saved[a.key]=a.value;return;}if(c==='settings_get')return w.saved[a.key]??null;if(c==='system_accent_color')return '#0088cc';return null;}};
function Demo(){const {theme,dark}=useAppTheme();w.theme=theme;return <FluentProvider theme={theme}><div data-style="forest" data-color-mode={dark?'dark':'light'} style={{height:'100vh'}}><Button appearance="primary">强调色按钮</Button><div className="dw-context-menu" data-testid="menu">菜单预览</div>
<Spinner size="tiny" label="正在加载"/>
<Button icon={<Spinner size="tiny"/>}>正在连接</Button>
<span className="dw-tab-activity"><Spinner size="extra-tiny" aria-label="后台任务"/></span>
<SettingsWorkspace/></div></FluentProvider>};createRoot(document.getElementById('root')!).render(<Demo/>);
