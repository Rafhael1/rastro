import '@fontsource-variable/atkinson-hyperlegible-next/wght.css';
import '@fontsource-variable/literata/opsz.css';
import '../styles.css';
import { emitTo, listen } from '@tauri-apps/api/event';
import { startDiary } from '../app.js';
import { applyCapture } from '../intelligence.js';
import '../briefing.js';
import '../people.js';
import '../mascot.js';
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
