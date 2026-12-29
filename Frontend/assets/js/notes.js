import { initCalendar } from "./calendar.js?v=20261229c";

export function initNotes() {
  if (!document.getElementById('calendar-days')) return;
  initCalendar();
}
