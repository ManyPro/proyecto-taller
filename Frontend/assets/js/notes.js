import { initCalendar } from "./calendar.js?v=20261229g";

export function initNotes() {
  if (!document.getElementById('calendar-days')) return;
  initCalendar();
}
