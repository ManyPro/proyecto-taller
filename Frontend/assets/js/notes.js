import { initCalendar } from "./calendar.js?v=20261230a";

export function initNotes() {
  if (!document.getElementById('calendar-days')) return;
  initCalendar();
}
