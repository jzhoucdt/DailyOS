import './nativeFetch';
import '../src/workspace.css';
import { createRoot } from 'react-dom/client';
import DesktopWidgetApp from '../src/features/widgets/DesktopWidgetApp';

const rootElement = document.getElementById('widget-root');
if (!rootElement) throw new Error('DailyOS desktop widget root is missing');

createRoot(rootElement).render(<DesktopWidgetApp />);
