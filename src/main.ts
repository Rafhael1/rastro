import '@fontsource-variable/atkinson-hyperlegible-next/wght.css';
import '@fontsource-variable/literata/opsz.css';
import '../styles.css';
import { enableNotes, startNotes } from './notes';
import { emitTo, listen } from '@tauri-apps/api/event';
import { startDiary } from '../app.js';
import { applyCapture } from '../intelligence.js';
import '../people.js';
import '../mascot.js';
import { startNotifications } from './notifications';
import './settings';
import { startSync } from './sync';
import { startUpdates } from './updates';

void startDiary().then(() => {
  void startNotes();
  startNotifications();
  void startUpdates();
  void startSync();
});
void listen<Parameters<typeof applyCapture>[0]>('rastro:capture', ({ payload }) => {
  void emitTo('capture', 'rastro:capture-result', applyCapture(payload));
});

enableNotes();
