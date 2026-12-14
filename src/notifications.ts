import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
import { dateKey, pendingReview } from '../app.js';

const notifiedKey = 'rastro.notificacao.data';
const firstHour = 8;

/** Sends at most one grouped notification a day with the follow-ups due, never with note text. */
async function notifyDueReviews() {
  const now = new Date();
  const day = dateKey(now);
  if (now.getHours() < firstHour || localStorage.getItem(notifiedKey) === day) return;
  const due = pendingReview(day).filter(({ task }) => task.reviewOn && task.reviewOn <= day).length;
  if (!due) return;
  // The review list already shows the day to someone looking at the window.
  if (document.visibilityState === 'visible' && document.hasFocus()) {
    localStorage.setItem(notifiedKey, day);
    return;
  }
  if (!(await isPermissionGranted()) && (await requestPermission()) !== 'granted') return;
  sendNotification({ title: 'Rastro', body: `${due} ${due === 1 ? 'retomada' : 'retomadas'} para hoje` });
  localStorage.setItem(notifiedKey, day);
}

export function startNotifications() {
  const check = () => void notifyDueReviews().catch(() => {
    // Without permission or a notification service, the review list remains the reminder.
  });
  check();
  setInterval(check, 60_000);
}
