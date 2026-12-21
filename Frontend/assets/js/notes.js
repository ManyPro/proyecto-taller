import { initCalendar } from "./calendar.js?v=20261221i";

export function initNotes() {
  if (!document.getElementById('calendar-days')) return;
  initCalendar();
}
