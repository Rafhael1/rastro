import '@fontsource-variable/atkinson-hyperlegible-next/wght.css';
import '@fontsource-variable/literata/opsz.css';
import '../../styles.css';
import { startDiary } from '../../app.js';
import '../../briefing.js';
import '../../people.js';
import { startSync } from '../sync';
import './settings';

document.querySelector('#privacy-note span')!.textContent = 'Dados neste navegador. As ações de IA enviam trechos à OpenAI.';
document.querySelector('#import-file')!.firstChild!.textContent = 'Importar diário (JSON)';

void startDiary().then(startSync);

if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js');
