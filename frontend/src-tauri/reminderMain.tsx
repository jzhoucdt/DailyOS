import './nativeFetch';
import '../src/workspace.css';
import { createRoot } from 'react-dom/client';
import { DesktopReminderApp } from '../src/features/reminder/DesktopReminderApp';
import { initializeI18n } from '../src/i18n';

const rootElement = document.getElementById('reminder-root');
if (!rootElement) throw new Error('DailyOS desktop reminder root is missing');
initializeI18n('app.reminderTitle');

createRoot(rootElement).render(<DesktopReminderApp />);
