import '@fontsource-variable/atkinson-hyperlegible-next/wght.css';
import '@fontsource-variable/literata/opsz.css';
import '../styles.css';
import { invoke } from '@tauri-apps/api/core';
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
  startNotifications();
  void startUpdates();
  void startSync();
});
void listen<Parameters<typeof applyCapture>[0]>('rastro:capture', ({ payload }) => {
  void emitTo('capture', 'rastro:capture-result', applyCapture(payload));
});

const openNotes = document.querySelector<HTMLButtonElement>('#open-notes')!;
openNotes.hidden = false;
openNotes.onclick = () => void invoke('open_notes');
