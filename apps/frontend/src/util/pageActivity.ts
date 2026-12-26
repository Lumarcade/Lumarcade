/** Handle both visibility and the page cache. Some mobile browsers only blur on lock. */
export function watchPageActivity(suspend: () => void, resume: () => void) {
  let away = false;
  const leave = () => {
    away = true;
    suspend();
  };
  const enter = () => {
    if (!away || document.visibilityState !== "visible") return;
    away = false;
    resume();
  };
  const visibility = () => (document.visibilityState === "visible" ? enter() : leave());
  const show = (event: PageTransitionEvent) => {
    if (event.persisted && !away) leave();
    enter();
  };
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("blur", leave);
  window.addEventListener("focus", enter);
  window.addEventListener("pagehide", leave);
  window.addEventListener("pageshow", show);
  visibility();
  return () => {
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("blur", leave);
    window.removeEventListener("focus", enter);
    window.removeEventListener("pagehide", leave);
    window.removeEventListener("pageshow", show);
  };
}
