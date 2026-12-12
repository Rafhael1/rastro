import '@fontsource-variable/dm-sans/wght.css';
import '@fontsource-variable/geist/wght.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource/ibm-plex-mono/latin-600.css';
import '../styles.css';
import { emitTo, listen } from '@tauri-apps/api/event';
import { startDiary } from '../app.js';
import { applyCapture } from '../intelligence.js';
import '../briefing.js';
import '../people.js';
import { startNotifications } from './notifications';
import './settings';
import { startSync } from './sync';

void startDiary().then(() => {
  startNotifications();
  void startSync();
});
void listen<Parameters<typeof applyCapture>[0]>('rastro:capture', ({ payload }) => {
  void emitTo('capture', 'rastro:capture-result', applyCapture(payload));
});
