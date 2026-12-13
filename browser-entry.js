import { startDiary } from '/app.js';
import { scanNotes } from '/intelligence.js';
import '/briefing.js';
import '/people.js';
import '/mascot.js';

const styles = document.createElement('link');
styles.rel = 'stylesheet';
styles.href = '/styles.css';
document.head.append(styles);
document.querySelector('#privacy-note span').textContent = 'Dados e IA no dispositivo.';

let scanTimer;
const cancelScan = () => clearTimeout(scanTimer);
document.addEventListener('rastro:notes', () => {
  cancelScan();
  if (document.querySelector('#notes').value.trim()) {
    scanTimer = setTimeout(() => scanNotes({ quiet: true }), 2300);
  }
});
document.addEventListener('rastro:day', cancelScan);
document.querySelector('#scan-notes').addEventListener('click', cancelScan);

void startDiary();
