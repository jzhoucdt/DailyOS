import './nativeFetch';
import '../src/workspace.css';
import { createRoot } from 'react-dom/client';
import DesktopWidgetApp from '../src/features/widgets/DesktopWidgetApp';
import { initializeI18n } from '../src/i18n';

const rootElement = document.getElementById('widget-root');
if (!rootElement) throw new Error('DailyOS desktop widget root is missing');
initializeI18n('app.widgetTitle');

createRoot(rootElement).render(<DesktopWidgetApp />);
