import './nativeFetch';
import '../src/workspace.css';
import { createRoot } from 'react-dom/client';
import { DesktopReminderApp } from '../src/features/reminder/DesktopReminderApp';

const rootElement = document.getElementById('reminder-root');
if (!rootElement) throw new Error('DailyOS desktop reminder root is missing');

createRoot(rootElement).render(<DesktopReminderApp />);
