import { initCalendar } from "./calendar.js?v=20261221k";

export function initNotes() {
  if (!document.getElementById('calendar-days')) return;
  initCalendar();
}
