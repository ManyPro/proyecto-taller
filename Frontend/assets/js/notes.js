import { initCalendar } from "./calendar.js?v=20261229e";

export function initNotes() {
  if (!document.getElementById('calendar-days')) return;
  initCalendar();
}
