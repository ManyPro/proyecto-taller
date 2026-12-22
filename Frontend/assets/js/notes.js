import { initCalendar } from "./calendar.js?v=20261222a";

export function initNotes() {
  if (!document.getElementById('calendar-days')) return;
  initCalendar();
}
